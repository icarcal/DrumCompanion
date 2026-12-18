/*
 * drum-engine: DrumCompanion's native low-latency audio sidecar.
 *
 * Line-based protocol on stdin/stdout (one command per line, single-line JSON
 * replies). See docs/superpowers/specs/2026-12-18-native-low-latency-audio-design.md.
 *
 * Threads:
 *   - main thread ("stdin thread"): parses commands, decodes samples, opens and
 *     closes the device, and pushes play/choke/master/flush commands into a
 *     lock-free single-producer single-consumer ring.
 *   - audio thread (miniaudio data callback): drains the ring and mixes. It
 *     never allocates, locks or does I/O.
 *
 * The engine always runs at ENGINE_RATE (48 kHz). Samples are decoded once to
 * float32 stereo at that rate, so voices play back with an integer position
 * and no per-voice resampling.
 */
#define MA_NO_ENCODING
#define MA_NO_GENERATION
#define MA_NO_ENGINE
#define MA_NO_NODE_GRAPH
#define MA_NO_RESOURCE_MANAGER
#define MA_ENABLE_ONLY_SPECIFIC_BACKENDS
#define MA_ENABLE_WASAPI
#define MINIAUDIO_IMPLEMENTATION
#include "vendor/miniaudio.h"

#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <errno.h>

#ifdef _WIN32
#include <windows.h>
#include <io.h>
#include <fcntl.h>
#endif

/* ------------------------------------------------------------------------ */
/* Constants                                                                 */
/* ------------------------------------------------------------------------ */

#define ENGINE_RATE 48000u
#define CHANNELS 2
#define MAX_VOICES 64
#define MAX_VOICES_PER_KEY 8      /* MAX_VOICES_PER_SOUND in audio-engine.ts */
#define STEAL_FADE_MS 30.0f       /* VOICE_FADE_S in audio-engine.ts        */
#define MASTER_RAMP_MS 10.0f
#define MAX_SAMPLES 16384
#define MAX_SAMPLE_FRAMES (ENGINE_RATE * 300u) /* 5 minutes */
#define RING_SIZE 4096            /* power of two */
#define MAX_GAIN 16.0f
#define CLIP_KNEE 0.8f            /* soft clip is the identity below this */
#define LINE_MAX_BYTES 8192
#define FLUSH_TIMEOUT_MS 1000

/* ------------------------------------------------------------------------ */
/* Samples                                                                   */
/* ------------------------------------------------------------------------ */

typedef struct {
  float *data;       /* interleaved stereo; owned by the stdin thread */
  uint32_t frames;
} Sample;

/* Published sample table. The stdin thread writes `frames` first and then
 * stores `data` with release order; the audio thread loads `data` with
 * acquire order, so a non-NULL pointer always comes with valid frames. */
typedef struct {
  _Atomic(float *) data;
  _Atomic uint32_t frames;
} SampleSlot;

static SampleSlot g_slots[MAX_SAMPLES];

/* ------------------------------------------------------------------------ */
/* Command ring (stdin thread -> audio thread)                               */
/* ------------------------------------------------------------------------ */

enum { CMD_PLAY = 1, CMD_CHOKE, CMD_MASTER, CMD_FLUSH };

typedef struct {
  int type;
  int32_t sample;   /* play */
  int32_t group;    /* play: choke group this voice belongs to; choke: group */
  int32_t key;      /* play: voice key */
  float gain;       /* play, master */
  float fadeMs;     /* choke */
  uint32_t gen;     /* flush */
} Cmd;

typedef struct {
  Cmd buf[RING_SIZE];
  _Atomic uint32_t head; /* written by producer */
  _Atomic uint32_t tail; /* written by consumer */
} Ring;

static int ring_push(Ring *r, const Cmd *c) {
  uint32_t head = atomic_load_explicit(&r->head, memory_order_relaxed);
  uint32_t tail = atomic_load_explicit(&r->tail, memory_order_acquire);
  if (head - tail >= RING_SIZE) return 0;
  r->buf[head & (RING_SIZE - 1)] = *c;
  atomic_store_explicit(&r->head, head + 1, memory_order_release);
  return 1;
}

static int ring_pop(Ring *r, Cmd *out) {
  uint32_t tail = atomic_load_explicit(&r->tail, memory_order_relaxed);
  uint32_t head = atomic_load_explicit(&r->head, memory_order_acquire);
  if (tail == head) return 0;
  *out = r->buf[tail & (RING_SIZE - 1)];
  atomic_store_explicit(&r->tail, tail + 1, memory_order_release);
  return 1;
}

/* Only call when no consumer is running. */
static void ring_reset(Ring *r) {
  atomic_store(&r->head, 0);
  atomic_store(&r->tail, 0);
}

/* ------------------------------------------------------------------------ */
/* Mixer (audio thread only, except while no device is running)              */
/* ------------------------------------------------------------------------ */

typedef struct {
  int active;
  const float *data;
  uint32_t frames;
  uint32_t pos;
  float gain;
  int32_t group;
  int32_t key;
  int fading;
  float fade;      /* 1 -> 0 while fading */
  float fadeStep;  /* subtracted per frame */
  uint32_t fadeLeft; /* frames until silent */
  uint64_t serial; /* higher = newer */
} Voice;

typedef struct {
  Voice voices[MAX_VOICES];
  uint64_t serial;
  uint32_t rate;
  float master;
  float masterTarget;
  float masterStep;
  uint32_t masterRampLeft;
  _Atomic uint32_t flushAck;
} Mixer;

static void mixer_init(Mixer *m, uint32_t rate) {
  memset(m->voices, 0, sizeof m->voices);
  m->serial = 0;
  m->rate = rate;
  m->master = m->masterTarget = 1.0f;
  m->masterStep = 0.0f;
  m->masterRampLeft = 0;
  atomic_store(&m->flushAck, 0);
}

static void mixer_kill_all(Mixer *m) {
  for (int i = 0; i < MAX_VOICES; i++) m->voices[i].active = 0;
}

static void voice_fade(Mixer *m, Voice *v, float ms) {
  float f = ms * (float)m->rate / 1000.0f;
  uint32_t n = f < 1.0f ? 1u : (uint32_t)(f + 0.5f);
  if (v->fading && n >= v->fadeLeft) return; /* never slow a fade down */
  v->fadeLeft = n;
  v->fadeStep = v->fade / (float)n;
  v->fading = 1;
}

static void mixer_play(Mixer *m, int32_t sampleId, float gain, int32_t group, int32_t key) {
  if (sampleId < 0 || sampleId >= MAX_SAMPLES) return;
  float *data = atomic_load_explicit(&g_slots[sampleId].data, memory_order_acquire);
  if (!data) return; /* unloaded since the command was queued */
  uint32_t frames = atomic_load_explicit(&g_slots[sampleId].frames, memory_order_relaxed);

  /* Per-key cap: like the Web Audio engine, once this key already has
   * MAX_VOICES_PER_KEY live voices, fade the oldest ones out. */
  int live = 0;
  for (int i = 0; i < MAX_VOICES; i++) {
    Voice *v = &m->voices[i];
    if (v->active && !v->fading && v->key == key) live++;
  }
  while (live >= MAX_VOICES_PER_KEY) {
    Voice *oldest = NULL;
    for (int i = 0; i < MAX_VOICES; i++) {
      Voice *v = &m->voices[i];
      if (v->active && !v->fading && v->key == key && (!oldest || v->serial < oldest->serial)) oldest = v;
    }
    if (!oldest) break;
    voice_fade(m, oldest, STEAL_FADE_MS);
    live--;
  }

  /* Slot: a free one; else the fading voice that is quietest; else the
   * oldest voice (hard cut, only when all 64 voices are live). */
  Voice *slot = NULL;
  for (int i = 0; i < MAX_VOICES && !slot; i++)
    if (!m->voices[i].active) slot = &m->voices[i];
  if (!slot) {
    for (int i = 0; i < MAX_VOICES; i++) {
      Voice *v = &m->voices[i];
      if (v->fading && (!slot || v->fade < slot->fade)) slot = v;
    }
  }
  if (!slot) {
    for (int i = 0; i < MAX_VOICES; i++) {
      Voice *v = &m->voices[i];
      if (!slot || v->serial < slot->serial) slot = v;
    }
  }
  slot->active = 1;
  slot->data = data;
  slot->frames = frames;
  slot->pos = 0;
  slot->gain = gain;
  slot->group = group;
  slot->key = key;
  slot->fading = 0;
  slot->fade = 1.0f;
  slot->fadeStep = 0.0f;
  slot->fadeLeft = 0;
  slot->serial = ++m->serial;
}

static void mixer_choke(Mixer *m, int32_t group, float fadeMs) {
  if (group < 0) return; /* negative = no group */
  for (int i = 0; i < MAX_VOICES; i++) {
    Voice *v = &m->voices[i];
    if (v->active && v->group == group) voice_fade(m, v, fadeMs);
  }
}

static void mixer_master(Mixer *m, float gain) {
  uint32_t n = (uint32_t)(MASTER_RAMP_MS * (float)m->rate / 1000.0f);
  if (n < 1) n = 1;
  m->masterTarget = gain;
  m->masterStep = (gain - m->master) / (float)n;
  m->masterRampLeft = n;
}

static void mixer_apply(Mixer *m, const Cmd *c) {
  switch (c->type) {
    case CMD_PLAY: mixer_play(m, c->sample, c->gain, c->group, c->key); break;
    case CMD_CHOKE: mixer_choke(m, c->group, c->fadeMs); break;
    case CMD_MASTER: mixer_master(m, c->gain); break;
    case CMD_FLUSH:
      mixer_kill_all(m);
      atomic_store_explicit(&m->flushAck, c->gen, memory_order_release);
      break;
    default: break;
  }
}

/* Identity below CLIP_KNEE, then a tanh shoulder that approaches 1.0. The
 * slope is continuous at the knee, so there is no audible corner. */
static inline float soft_clip(float x) {
  if (x != x) return 0.0f; /* NaN guard */
  float a = fabsf(x);
  if (a <= CLIP_KNEE) return x;
  const float room = 1.0f - CLIP_KNEE;
  float y = CLIP_KNEE + room * tanhf((a - CLIP_KNEE) / room);
  if (y > 1.0f) y = 1.0f;
  return x < 0.0f ? -y : y;
}

/* Renders `frames` stereo frames into `out` (overwrites it). */
static void mixer_render(Mixer *m, float *out, uint32_t frames) {
  memset(out, 0, (size_t)frames * CHANNELS * sizeof(float));

  for (int i = 0; i < MAX_VOICES; i++) {
    Voice *v = &m->voices[i];
    if (!v->active) continue;
    uint32_t left = v->frames - v->pos;
    uint32_t n = frames < left ? frames : left;
    const float *src = v->data + (size_t)v->pos * CHANNELS;
    float g = v->gain;
    if (!v->fading) {
      for (uint32_t f = 0; f < n; f++) {
        out[2 * f] += src[2 * f] * g;
        out[2 * f + 1] += src[2 * f + 1] * g;
      }
    } else {
      float fade = v->fade;
      uint32_t left = v->fadeLeft;
      for (uint32_t f = 0; f < n && left; f++) {
        fade = --left ? fade - v->fadeStep : 0.0f; /* lands on exactly 0 */
        float k = g * fade;
        out[2 * f] += src[2 * f] * k;
        out[2 * f + 1] += src[2 * f + 1] * k;
      }
      v->fade = fade;
      v->fadeLeft = left;
      if (!left) { v->active = 0; continue; }
    }
    v->pos += n;
    if (v->pos >= v->frames) v->active = 0;
  }

  for (uint32_t f = 0; f < frames; f++) {
    if (m->masterRampLeft) {
      if (--m->masterRampLeft == 0) m->master = m->masterTarget;
      else m->master += m->masterStep;
    }
    float mg = m->master;
    out[2 * f] = soft_clip(out[2 * f] * mg);
    out[2 * f + 1] = soft_clip(out[2 * f + 1] * mg);
  }
}

/* Drains the ring, then renders. This is the whole audio callback body. */
static void mixer_process(Mixer *m, Ring *r, float *out, uint32_t frames) {
  Cmd c;
  while (ring_pop(r, &c)) mixer_apply(m, &c);
  mixer_render(m, out, frames);
}

/* ------------------------------------------------------------------------ */
/* Engine state (stdin thread)                                               */
/* ------------------------------------------------------------------------ */

/* Health counters written by the audio thread (relaxed atomics, no locks). */
static _Atomic uint64_t g_callbacks = 0;
static _Atomic uint64_t g_framesOut = 0;
static _Atomic uint32_t g_liveVoices = 0;

static Mixer g_mixer;
static Ring g_ring;
static ma_context g_ctx;
static int g_ctxOk = 0;
static ma_device g_dev;
static int g_devOpen = 0;
static _Atomic int g_closing = 0;
static uint32_t g_flushGen = 0;
static Sample g_owned[MAX_SAMPLES]; /* stdin thread's view; frees from here */

#ifdef _WIN32
static CRITICAL_SECTION g_outLock;
#endif

static void out_line(const char *s) {
#ifdef _WIN32
  EnterCriticalSection(&g_outLock);
#endif
  fputs(s, stdout);
  fputc('\n', stdout);
  fflush(stdout);
#ifdef _WIN32
  LeaveCriticalSection(&g_outLock);
#endif
}

/* Appends `s` JSON-escaped (without quotes) to buf. */
static void json_escape(char *buf, size_t cap, const char *s) {
  size_t n = strlen(buf);
  for (; *s && n + 7 < cap; s++) {
    unsigned char ch = (unsigned char)*s;
    if (ch == '"' || ch == '\\') { buf[n++] = '\\'; buf[n++] = (char)ch; }
    else if (ch < 0x20) n += (size_t)snprintf(buf + n, cap - n, "\\u%04x", ch);
    else buf[n++] = (char)ch;
  }
  buf[n] = 0;
}

static void reply_error(const char *msg) {
  char buf[1024] = "{\"error\":\"";
  json_escape(buf, sizeof buf - 3, msg);
  strcat(buf, "\"}");
  out_line(buf);
}

static void audio_cb(ma_device *d, void *out, const void *in, ma_uint32 frames) {
  (void)d; (void)in;
  mixer_process(&g_mixer, &g_ring, (float *)out, frames);
  uint32_t live = 0;
  for (int i = 0; i < MAX_VOICES; i++) live += (uint32_t)g_mixer.voices[i].active;
  atomic_store_explicit(&g_liveVoices, live, memory_order_relaxed);
  atomic_fetch_add_explicit(&g_callbacks, 1, memory_order_relaxed);
  atomic_fetch_add_explicit(&g_framesOut, frames, memory_order_relaxed);
}

static void notify_cb(const ma_device_notification *n) {
  if (n->type == ma_device_notification_type_stopped && !atomic_load(&g_closing))
    out_line("{\"event\":\"stopped\"}");
  else if (n->type == ma_device_notification_type_rerouted)
    out_line("{\"event\":\"rerouted\"}");
}

static void device_close(void) {
  if (!g_devOpen) return;
  atomic_store(&g_closing, 1);
  ma_device_uninit(&g_dev); /* waits for the audio thread to finish */
  g_devOpen = 0;
  atomic_store(&g_closing, 0);
  /* No consumer now: drop queued commands, silence voices, and apply any
   * pending master target immediately so it carries over to the next open. */
  ring_reset(&g_ring);
  mixer_kill_all(&g_mixer);
  g_mixer.master = g_mixer.masterTarget;
  g_mixer.masterRampLeft = 0;
  atomic_store(&g_liveVoices, 0);
}

static int audio_running(void) {
  return g_devOpen && ma_device_is_started(&g_dev);
}

/* ------------------------------------------------------------------------ */
/* Commands                                                                  */
/* ------------------------------------------------------------------------ */

static char *next_tok(char **p) {
  char *s = *p;
  while (*s == ' ' || *s == '\t') s++;
  if (!*s) { *p = s; return NULL; }
  char *e = s;
  while (*e && *e != ' ' && *e != '\t') e++;
  if (*e) *e++ = 0;
  *p = e;
  return s;
}

static int parse_int(const char *s, int32_t *out) {
  if (!s) return 0;
  char *end;
  errno = 0;
  long long v = strtoll(s, &end, 10);
  if (end == s || *end || errno || v < INT32_MIN || v > INT32_MAX) return 0;
  *out = (int32_t)v;
  return 1;
}

static int parse_float(const char *s, float *out) {
  if (!s) return 0;
  char *end;
  float v = strtof(s, &end);
  if (end == s || *end || !isfinite(v)) return 0;
  *out = v;
  return 1;
}

static int no_more(char **p) { return next_tok(p) == NULL; }

static void cmd_play(char *args) {
  int32_t id, group, key; float gain;
  if (!parse_int(next_tok(&args), &id) || !parse_float(next_tok(&args), &gain) ||
      !parse_int(next_tok(&args), &group) || !parse_int(next_tok(&args), &key) || !no_more(&args)) {
    reply_error("usage: play <sampleId> <gain> <group> <voiceKey>");
    return;
  }
  if (id < 0 || id >= MAX_SAMPLES || !g_owned[id].data) { reply_error("play: sample not loaded"); return; }
  if (gain < 0.0f || gain > MAX_GAIN) { reply_error("play: gain out of range"); return; }
  if (!g_devOpen) { reply_error("play: device not open"); return; }
  Cmd c = { .type = CMD_PLAY, .sample = id, .gain = gain, .group = group, .key = key };
  if (!ring_push(&g_ring, &c)) reply_error("play: command queue full");
}

static void cmd_choke(char *args) {
  int32_t group; float ms;
  if (!parse_int(next_tok(&args), &group) || !parse_float(next_tok(&args), &ms) || !no_more(&args) || ms < 0.0f || ms > 60000.0f) {
    reply_error("usage: choke <group> <fadeMs>");
    return;
  }
  if (!g_devOpen) return; /* no voices can be sounding */
  Cmd c = { .type = CMD_CHOKE, .group = group, .fadeMs = ms };
  if (!ring_push(&g_ring, &c)) reply_error("choke: command queue full");
}

static void cmd_master(char *args) {
  float gain;
  if (!parse_float(next_tok(&args), &gain) || !no_more(&args) || gain < 0.0f || gain > MAX_GAIN) {
    reply_error("usage: master <gain 0..16>");
    return;
  }
  if (!g_devOpen) { g_mixer.master = g_mixer.masterTarget = gain; g_mixer.masterRampLeft = 0; return; }
  Cmd c = { .type = CMD_MASTER, .gain = gain };
  if (!ring_push(&g_ring, &c)) reply_error("master: command queue full");
}

static void cmd_devices(char *args) {
  if (!no_more(&args)) { reply_error("usage: devices"); return; }
  if (!g_ctxOk) { reply_error("audio backend unavailable"); return; }
  ma_device_info *infos; ma_uint32 count;
  if (ma_context_get_devices(&g_ctx, &infos, &count, NULL, NULL) != MA_SUCCESS) {
    reply_error("could not list devices");
    return;
  }
  size_t cap = 256 + (size_t)count * (MA_MAX_DEVICE_NAME_LENGTH * 6 + 64);
  char *buf = malloc(cap);
  if (!buf) { reply_error("out of memory"); return; }
  strcpy(buf, "{\"devices\":[");
  for (ma_uint32 i = 0; i < count; i++) {
    size_t n = strlen(buf);
    snprintf(buf + n, cap - n, "%s{\"index\":%u,\"name\":\"", i ? "," : "", i);
    json_escape(buf, cap - 64, infos[i].name);
    n = strlen(buf);
    snprintf(buf + n, cap - n, "\",\"isDefault\":%s}", infos[i].isDefault ? "true" : "false");
  }
  strcat(buf, "]}");
  out_line(buf);
  free(buf);
}

static void cmd_open(char *args) {
  char *modeS = next_tok(&args);
  int32_t idx;
  if (!modeS || !parse_int(next_tok(&args), &idx) || !no_more(&args) ||
      (strcmp(modeS, "shared") != 0 && strcmp(modeS, "exclusive") != 0)) {
    reply_error("usage: open <shared|exclusive> <deviceIndex|-1>");
    return;
  }
  if (!g_ctxOk) { reply_error("audio backend unavailable"); return; }
  int exclusive = strcmp(modeS, "exclusive") == 0;

  /* Validate before touching the open device, so a bad index keeps it. */
  ma_device_info *infos; ma_uint32 count;
  if (ma_context_get_devices(&g_ctx, &infos, &count, NULL, NULL) != MA_SUCCESS) {
    reply_error("could not list devices");
    return;
  }
  if (idx < -1 || (idx >= 0 && (ma_uint32)idx >= count)) { reply_error("open: no such device index"); return; }
  ma_device_id id = idx >= 0 ? infos[idx].id : (ma_device_id){0};

  /* Exclusive mode needs the device released first, so always close. A
   * failed open below therefore leaves no device open. */
  device_close();

  ma_device_config c = ma_device_config_init(ma_device_type_playback);
  c.playback.pDeviceID = idx >= 0 ? &id : NULL;
  c.playback.format = ma_format_f32;
  c.playback.channels = CHANNELS;
  c.playback.shareMode = exclusive ? ma_share_mode_exclusive : ma_share_mode_shared;
  c.sampleRate = ENGINE_RATE;
  c.periodSizeInFrames = 128;
  c.periods = 2;
  c.performanceProfile = ma_performance_profile_low_latency;
  c.wasapi.noAutoConvertSRC = MA_TRUE;
  c.dataCallback = audio_cb;
  c.notificationCallback = notify_cb;

  ring_reset(&g_ring);
  mixer_kill_all(&g_mixer);
  ma_result r = ma_device_init(&g_ctx, &c, &g_dev);
  if (r != MA_SUCCESS) {
    char msg[256];
    snprintf(msg, sizeof msg, "open %s failed: %s", modeS, ma_result_description(r));
    reply_error(msg);
    return;
  }
  g_devOpen = 1;
  r = ma_device_start(&g_dev);
  if (r != MA_SUCCESS) {
    char msg[256];
    snprintf(msg, sizeof msg, "start %s failed: %s", modeS, ma_result_description(r));
    device_close();
    reply_error(msg);
    return;
  }
  ma_uint32 period = g_dev.playback.internalPeriodSizeInFrames;
  ma_uint32 periods = g_dev.playback.internalPeriods;
  ma_uint32 rate = g_dev.playback.internalSampleRate;
  double ms = rate ? 1000.0 * period * periods / rate : 0.0;
  char buf[1024] = "{\"opened\":{\"mode\":\"";
  strcat(buf, exclusive ? "exclusive" : "shared");
  strcat(buf, "\",\"device\":\"");
  json_escape(buf, sizeof buf - 200, g_dev.playback.name);
  size_t n = strlen(buf);
  snprintf(buf + n, sizeof buf - n, "\",\"periodFrames\":%u,\"periods\":%u,\"sampleRate\":%u,\"bufferMs\":%.2f}}",
           period, periods, rate, ms);
  out_line(buf);
}

static void cmd_close(char *args) {
  if (!no_more(&args)) { reply_error("usage: close"); return; }
  device_close();
  out_line("{\"closed\":true}");
}

/* Decodes a file to float32 stereo at ENGINE_RATE. Returns NULL on failure
 * with `err` set. */
static float *decode_file(const char *utf8Path, uint32_t *outFrames, char *err, size_t errCap) {
  ma_decoder_config dc = ma_decoder_config_init(ma_format_f32, CHANNELS, ENGINE_RATE);
  ma_decoder dec;
  ma_result r;
#ifdef _WIN32
  int wlen = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8Path, -1, NULL, 0);
  if (wlen <= 0) { snprintf(err, errCap, "load: path is not valid UTF-8"); return NULL; }
  wchar_t *wpath = malloc((size_t)wlen * sizeof(wchar_t));
  if (!wpath) { snprintf(err, errCap, "out of memory"); return NULL; }
  MultiByteToWideChar(CP_UTF8, 0, utf8Path, -1, wpath, wlen);
  r = ma_decoder_init_file_w(wpath, &dc, &dec);
  free(wpath);
#else
  r = ma_decoder_init_file(utf8Path, &dc, &dec);
#endif
  if (r != MA_SUCCESS) { snprintf(err, errCap, "load: cannot decode: %s", ma_result_description(r)); return NULL; }

  ma_uint64 expect = 0;
  ma_decoder_get_length_in_pcm_frames(&dec, &expect);
  size_t cap = expect > 0 && expect < MAX_SAMPLE_FRAMES ? (size_t)expect + 1024 : ENGINE_RATE;
  float *buf = malloc(cap * CHANNELS * sizeof(float));
  size_t have = 0;
  while (buf) {
    if (have == cap) {
      if (cap >= MAX_SAMPLE_FRAMES) { free(buf); buf = NULL; ma_decoder_uninit(&dec); snprintf(err, errCap, "load: sample longer than 5 minutes"); return NULL; }
      size_t ncap = cap * 2 > MAX_SAMPLE_FRAMES ? MAX_SAMPLE_FRAMES : cap * 2;
      float *nb = realloc(buf, ncap * CHANNELS * sizeof(float));
      if (!nb) { free(buf); buf = NULL; break; }
      buf = nb; cap = ncap;
    }
    ma_uint64 got = 0;
    r = ma_decoder_read_pcm_frames(&dec, buf + have * CHANNELS, cap - have, &got);
    have += (size_t)got;
    if (r != MA_SUCCESS || got == 0) break;
  }
  ma_decoder_uninit(&dec);
  if (!buf) { snprintf(err, errCap, "out of memory"); return NULL; }
  if (r != MA_SUCCESS && r != MA_AT_END) { free(buf); snprintf(err, errCap, "load: decode error: %s", ma_result_description(r)); return NULL; }
  if (have == 0) { free(buf); snprintf(err, errCap, "load: file has no audio"); return NULL; }
  float *shrunk = realloc(buf, have * CHANNELS * sizeof(float));
  if (shrunk) buf = shrunk;
  /* Sanitise: a corrupt file must not inject NaN/Inf into the mix. */
  for (size_t i = 0; i < have * CHANNELS; i++) if (!isfinite(buf[i])) buf[i] = 0.0f;
  *outFrames = (uint32_t)have;
  return buf;
}

static void cmd_load(char *args) {
  int32_t id;
  char *idS = next_tok(&args);
  while (*args == ' ' || *args == '\t') args++;
  char *path = args;
  if (!parse_int(idS, &id) || !*path) { reply_error("usage: load <sampleId> <absolute path>"); return; }
  if (id < 0 || id >= MAX_SAMPLES) { reply_error("load: sampleId out of range (0..16383)"); return; }
  if (g_owned[id].data) { reply_error("load: sampleId already loaded; unload-all first"); return; }
  char err[512];
  uint32_t frames = 0;
  float *data = decode_file(path, &frames, err, sizeof err);
  if (!data) { reply_error(err); return; }
  g_owned[id].data = data;
  g_owned[id].frames = frames;
  atomic_store_explicit(&g_slots[id].frames, frames, memory_order_relaxed);
  atomic_store_explicit(&g_slots[id].data, data, memory_order_release);
  char buf[96];
  snprintf(buf, sizeof buf, "{\"loaded\":%d,\"frames\":%u}", id, frames);
  out_line(buf);
}

static void sleep_ms(unsigned ms) {
#ifdef _WIN32
  Sleep(ms);
#else
  ma_sleep(ms);
#endif
}

/* Frees every sample. Unpublishes them, then makes sure the audio thread has
 * dropped every voice before freeing: a flush command the audio thread
 * acknowledges, or (if it does not answer) stopping the device. */
static int unload_all(void) {
  int count = 0;
  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (g_owned[i].data) count++;
    atomic_store_explicit(&g_slots[i].data, NULL, memory_order_release);
  }
  if (count == 0) return 0;

  int safe = 0;
  if (audio_running()) {
    Cmd c = { .type = CMD_FLUSH, .gen = ++g_flushGen };
    if (ring_push(&g_ring, &c)) {
      for (int waited = 0; waited < FLUSH_TIMEOUT_MS; waited++) {
        if (atomic_load_explicit(&g_mixer.flushAck, memory_order_acquire) == g_flushGen) { safe = 1; break; }
        sleep_ms(1);
      }
    }
    if (!safe) {
      atomic_store(&g_closing, 1);
      ma_device_stop(&g_dev); /* returns once the callback is no longer running */
      ring_reset(&g_ring);
      mixer_kill_all(&g_mixer);
      ma_device_start(&g_dev);
      atomic_store(&g_closing, 0);
    }
  } else {
    if (g_devOpen) ring_reset(&g_ring); /* device open but stopped: no consumer */
    mixer_kill_all(&g_mixer);
  }

  for (int i = 0; i < MAX_SAMPLES; i++) {
    free(g_owned[i].data);
    g_owned[i].data = NULL;
    g_owned[i].frames = 0;
    atomic_store(&g_slots[i].frames, 0);
  }
  return count;
}

static void cmd_unload_all(char *args) {
  if (!no_more(&args)) { reply_error("usage: unload-all"); return; }
  char buf[64];
  snprintf(buf, sizeof buf, "{\"unloaded\":%d}", unload_all());
  out_line(buf);
}

static void cmd_stats(char *args) {
  if (!no_more(&args)) { reply_error("usage: stats"); return; }
  uint32_t queued = atomic_load(&g_ring.head) - atomic_load(&g_ring.tail);
  char buf[256];
  snprintf(buf, sizeof buf, "{\"stats\":{\"open\":%s,\"running\":%s,\"callbacks\":%llu,\"frames\":%llu,\"queued\":%u,\"voices\":%u}}",
           g_devOpen ? "true" : "false", audio_running() ? "true" : "false",
           (unsigned long long)atomic_load(&g_callbacks), (unsigned long long)atomic_load(&g_framesOut),
           queued, atomic_load(&g_liveVoices));
  out_line(buf);
}

/* Returns 0 to keep going, 1 to quit. */
static int dispatch(char *line) {
  char *p = line;
  char *cmd = next_tok(&p);
  if (!cmd) return 0; /* blank line */
  /* play first: it is the hot path. */
  if (strcmp(cmd, "play") == 0) cmd_play(p);
  else if (strcmp(cmd, "choke") == 0) cmd_choke(p);
  else if (strcmp(cmd, "master") == 0) cmd_master(p);
  else if (strcmp(cmd, "ping") == 0) out_line("{\"pong\":true}");
  else if (strcmp(cmd, "stats") == 0) cmd_stats(p);
  else if (strcmp(cmd, "load") == 0) cmd_load(p);
  else if (strcmp(cmd, "devices") == 0) cmd_devices(p);
  else if (strcmp(cmd, "open") == 0) cmd_open(p);
  else if (strcmp(cmd, "close") == 0) cmd_close(p);
  else if (strcmp(cmd, "unload-all") == 0) cmd_unload_all(p);
  else if (strcmp(cmd, "quit") == 0) { out_line("{\"bye\":true}"); return 1; }
  else {
    char msg[128];
    snprintf(msg, sizeof msg, "unknown command: %.60s", cmd);
    reply_error(msg);
  }
  return 0;
}

/* ------------------------------------------------------------------------ */
/* Self-test: runs the mixer offline, no device                             */
/* ------------------------------------------------------------------------ */

static int g_failures = 0;
static int g_checks = 0;

static void check(int ok, const char *what) {
  g_checks++;
  if (ok) printf("  ok   %s\n", what);
  else { printf("  FAIL %s\n", what); g_failures++; }
}

static int st_publish(int id, uint32_t frames, float (*gen)(uint32_t f, int ch)) {
  float *d = malloc((size_t)frames * CHANNELS * sizeof(float));
  if (!d) return 0;
  for (uint32_t f = 0; f < frames; f++) {
    d[2 * f] = gen(f, 0);
    d[2 * f + 1] = gen(f, 1);
  }
  g_owned[id].data = d;
  g_owned[id].frames = frames;
  atomic_store(&g_slots[id].frames, frames);
  atomic_store(&g_slots[id].data, d);
  return 1;
}

static float gen_ramp(uint32_t f, int ch) { return (float)(f % 100) / 200.0f * (ch ? -1.0f : 1.0f); }
static float gen_dc(uint32_t f, int ch) { (void)f; (void)ch; return 0.5f; }
static float gen_square(uint32_t f, int ch) { return ((f / 24 + (uint32_t)ch) & 1) ? 1.0f : -1.0f; }

static void st_push(Cmd c) { ring_push(&g_ring, &c); }
static void st_play(int id, float gain, int group, int key) {
  st_push((Cmd){ .type = CMD_PLAY, .sample = id, .gain = gain, .group = group, .key = key });
}
static int st_active(int key) {
  int n = 0;
  for (int i = 0; i < MAX_VOICES; i++) if (g_mixer.voices[i].active && (key < 0 || g_mixer.voices[i].key == key)) n++;
  return n;
}
static int st_live(int key) {
  int n = 0;
  for (int i = 0; i < MAX_VOICES; i++) if (g_mixer.voices[i].active && !g_mixer.voices[i].fading && g_mixer.voices[i].key == key) n++;
  return n;
}
static void st_reset(void) { ring_reset(&g_ring); mixer_init(&g_mixer, ENGINE_RATE); }

static int selftest(void) {
  enum { BLOCK = 128, BIG = ENGINE_RATE * 2 };
  static float out[BIG * CHANNELS];
  printf("drum-engine selftest\n");

  if (!st_publish(0, 1000, gen_ramp) || !st_publish(1, ENGINE_RATE * 2, gen_dc) || !st_publish(2, ENGINE_RATE, gen_square)) {
    printf("FAIL: out of memory\n");
    return 1;
  }

  /* 1. Single play with gain: exact values, then silence, voice freed. */
  st_reset();
  st_play(0, 0.5f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 1200);
  int exact = 1;
  for (uint32_t f = 0; f < 1000; f++) {
    float wl = (float)(f % 100) / 200.0f * 0.5f, wr = -(float)(f % 100) / 200.0f * 0.5f;
    if (out[2 * f] != wl || out[2 * f + 1] != wr) { exact = 0; printf("    frame %u: got %.9g,%.9g want %.9g,%.9g\n", f, out[2 * f], out[2 * f + 1], wl, wr); break; }
  }
  check(exact, "single play at gain 0.5 reproduces sample * 0.5 exactly (1000 frames, L and R)");
  int silent = 1;
  for (uint32_t f = 1000; f < 1200; f++) if (out[2 * f] != 0.0f || out[2 * f + 1] != 0.0f) silent = 0;
  check(silent, "output is exactly 0 after the sample ends");
  check(st_active(-1) == 0, "voice is freed after the sample ends");

  /* Same, but split across 128-frame callbacks (position carries over). */
  st_reset();
  st_play(0, 0.25f, -1, 1);
  exact = 1;
  for (uint32_t base = 0; base < 1024; base += BLOCK) {
    mixer_process(&g_mixer, &g_ring, out, BLOCK);
    for (uint32_t f = 0; f < BLOCK; f++) {
      uint32_t g = base + f;
      float want = g < 1000 ? (float)(g % 100) / 200.0f * 0.25f : 0.0f;
      if (out[2 * f] != want) exact = 0;
    }
  }
  check(exact, "same play rendered in 128-frame blocks is sample-exact");

  /* 2. Voice cap: 9 plays on one key -> 8 live, oldest fading; it dies in 30 ms. */
  st_reset();
  for (int i = 0; i < 9; i++) st_play(1, 0.01f, -1, 7);
  st_play(1, 0.01f, -1, 8); /* another key, untouched */
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_live(7) == 8 && st_active(7) == 9, "9th play on a key leaves 8 live voices + 1 fading");
  int oldestFading = 0;
  for (int i = 0; i < MAX_VOICES; i++) {
    Voice *v = &g_mixer.voices[i];
    if (v->active && v->key == 7 && v->fading) oldestFading = v->serial == 1;
  }
  check(oldestFading, "the stolen voice is the oldest one");
  check(st_live(8) == 1, "other keys are not affected by the cap");
  mixer_process(&g_mixer, &g_ring, out, (uint32_t)(ENGINE_RATE * STEAL_FADE_MS / 1000.0f));
  check(st_active(7) == 8, "stolen voice is gone within 30 ms");
  for (int i = 0; i < 20; i++) st_play(1, 0.01f, -1, 7);
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_live(7) == 8, "20 more plays on the key still leave exactly 8 live voices");

  /* Steal fade is a smooth ramp: one voice at DC 0.5, gain 1, steal it. */
  st_reset();
  st_play(1, 1.0f, -1, 3);
  mixer_process(&g_mixer, &g_ring, out, 10);
  for (int i = 0; i < 8; i++) st_play(0, 0.0f, -1, 3); /* silent plays push it over the cap */
  mixer_process(&g_mixer, &g_ring, out, 1440);
  int mono = 1;
  for (int f = 1; f < 1440; f++) if (out[2 * f] > out[2 * (f - 1)]) mono = 0;
  check(mono && out[0] < 0.5f && out[0] > 0.49f && out[2 * 1439] == 0.0f && st_active(3) == 0, "steal fade ramps 0.5 -> 0 over 30 ms with no step up");

  /* 3. Choke: DC voice in group 4, choke 4 over 20 ms. */
  st_reset();
  st_play(1, 1.0f, 4, 10);
  st_play(1, 0.5f, 5, 11); /* different group keeps playing */
  mixer_process(&g_mixer, &g_ring, out, 64);
  st_push((Cmd){ .type = CMD_CHOKE, .group = 4, .fadeMs = 20.0f });
  uint32_t fadeFrames = ENGINE_RATE * 20 / 1000; /* 960 */
  mixer_process(&g_mixer, &g_ring, out, fadeFrames + 100);
  /* Output = voice4 fading from 0.5 + voice5 constant 0.25. */
  int dec = 1, reached = 1;
  for (uint32_t f = 1; f < fadeFrames; f++) if (out[2 * f] > out[2 * (f - 1)]) dec = 0;
  for (uint32_t f = fadeFrames; f < fadeFrames + 100; f++) if (fabsf(out[2 * f] - 0.25f) > 1e-6f) reached = 0;
  check(dec, "choke fade decreases monotonically");
  check(reached, "choked voice reaches 0 within the 20 ms fade (only the other group remains)");
  check(st_active(10) == 0 && st_active(11) == 1, "choked voice is freed; the other group's voice is not");
  st_push((Cmd){ .type = CMD_CHOKE, .group = -1, .fadeMs = 0.0f });
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_active(11) == 1, "choke -1 (no group) chokes nothing");
  st_push((Cmd){ .type = CMD_CHOKE, .group = 5, .fadeMs = 0.0f });
  mixer_process(&g_mixer, &g_ring, out, 2);
  check(st_active(11) == 0 && out[0] == 0.0f, "choke with 0 ms silences on the next frame");

  /* 4. Master ramp: DC 0.5 at gain 1, master 1 -> 0.2 over 10 ms. */
  st_reset();
  st_play(1, 1.0f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 16);
  st_push((Cmd){ .type = CMD_MASTER, .gain = 0.2f });
  uint32_t ramp = (uint32_t)(MASTER_RAMP_MS * ENGINE_RATE / 1000.0f); /* 480 */
  mixer_process(&g_mixer, &g_ring, out, ramp + 50);
  float maxStep = 0.0f; int rampMono = 1;
  for (uint32_t f = 1; f < ramp + 50; f++) {
    float d = out[2 * (f - 1)] - out[2 * f];
    if (d < -1e-7f) rampMono = 0;
    if (d > maxStep) maxStep = d;
  }
  check(out[0] < 0.5f && out[0] > 0.499f, "master ramp starts from the old gain (no jump)");
  check(rampMono, "master ramp is monotonic");
  check(maxStep < 0.5f * 0.8f / ramp * 1.01f, "master ramp has no step bigger than one ramp increment");
  check(out[2 * (ramp - 1)] == 0.5f * 0.2f && out[2 * (ramp + 49)] == 0.5f * 0.2f, "master reaches exactly 0.2 after 10 ms and holds");

  /* 5. 100 simultaneous full-scale plays at gain 4: no NaN, never above 1. */
  st_reset();
  for (int i = 0; i < 100; i++) st_play(2, 4.0f, i % 3, i);
  float peak = 0.0f; int nan = 0;
  for (uint32_t base = 0; base < ENGINE_RATE; base += BLOCK) {
    mixer_process(&g_mixer, &g_ring, out, BLOCK);
    for (uint32_t s = 0; s < BLOCK * CHANNELS; s++) {
      if (out[s] != out[s]) nan = 1;
      if (fabsf(out[s]) > peak) peak = fabsf(out[s]);
    }
  }
  printf("    100 plays: peak |x| = %.6f, active voices after = %d\n", peak, st_active(-1));
  check(!nan, "100 simultaneous plays: no NaN");
  check(peak <= 1.0f, "100 simultaneous plays: no sample above 1.0");
  check(peak > 0.9f, "100 simultaneous plays: soft clip still reaches near full scale");

  /* Soft clip is the identity below the knee and continuous. */
  check(soft_clip(0.8f) == 0.8f && soft_clip(-0.3f) == -0.3f, "soft clip is the identity below 0.8");
  check(soft_clip(1000.0f) <= 1.0f && soft_clip(-1000.0f) >= -1.0f && soft_clip(0.0f / 0.0f) == 0.0f, "soft clip bounds +-1 and maps NaN to 0");

  /* 6. Flush (unload-all handshake) kills voices and acknowledges. */
  st_reset();
  st_play(1, 1.0f, -1, 1);
  st_push((Cmd){ .type = CMD_FLUSH, .gen = 42 });
  mixer_process(&g_mixer, &g_ring, out, 4);
  check(st_active(-1) == 0 && atomic_load(&g_mixer.flushAck) == 42 && out[0] == 0.0f, "flush kills every voice and acknowledges its generation");

  /* Unpublished sample: a queued play is ignored by the audio thread. */
  st_reset();
  atomic_store(&g_slots[0].data, NULL);
  st_play(0, 1.0f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 4);
  check(st_active(-1) == 0, "play of an unpublished sample is ignored");

  for (int i = 0; i < 3; i++) { free(g_owned[i].data); g_owned[i].data = NULL; atomic_store(&g_slots[i].data, NULL); }

  if (g_failures) {
    printf("selftest FAILED: %d of %d checks failed\n", g_failures, g_checks);
    return 1;
  }
  printf("selftest passed: %d checks\n", g_checks);
  return 0;
}

/* ------------------------------------------------------------------------ */
/* Main                                                                      */
/* ------------------------------------------------------------------------ */

static void shutdown_engine(void) {
  device_close();
  unload_all();
  if (g_ctxOk) ma_context_uninit(&g_ctx);
  g_ctxOk = 0;
}

int main(int argc, char **argv) {
  mixer_init(&g_mixer, ENGINE_RATE);
  if (argc > 1 && strcmp(argv[1], "--selftest") == 0) return selftest();

#ifdef _WIN32
  InitializeCriticalSection(&g_outLock);
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  static char inbuf[1 << 16];
  setvbuf(stdin, inbuf, _IOFBF, sizeof inbuf);

  ma_backend backends[] = { ma_backend_wasapi };
  g_ctxOk = ma_context_init(backends, 1, NULL, &g_ctx) == MA_SUCCESS;

  static char line[LINE_MAX_BYTES];
  int quit = 0;
  while (!quit && fgets(line, sizeof line, stdin)) {
    size_t len = strlen(line);
    if (len == sizeof line - 1 && line[len - 1] != '\n') {
      int ch;
      while ((ch = fgetc(stdin)) != EOF && ch != '\n') {}
      reply_error("line too long");
      continue;
    }
    while (len && (line[len - 1] == '\n' || line[len - 1] == '\r')) line[--len] = 0;
    if (memchr(line, 0, len)) { reply_error("line contains a NUL byte"); continue; }
    quit = dispatch(line);
  }
  shutdown_engine();
  return 0;
}
