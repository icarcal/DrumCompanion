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
#if defined(__x86_64__) || defined(__i386__) || defined(_M_X64) || defined(_M_IX86)
#include <xmmintrin.h>
#define HAVE_SSE_CSR 1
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
#define HEADROOM_LIVE 56          /* above this many live voices, fade the oldest */
#define MAX_TOTAL_BYTES ((uint64_t)2 << 30) /* 2 GB of decoded audio */

/* ------------------------------------------------------------------------ */
/* Samples                                                                   */
/* ------------------------------------------------------------------------ */

typedef struct {
  float *data;       /* interleaved, 1 or 2 channels; owned by the stdin thread */
  uint32_t frames;
  uint32_t channels;
} Sample;

/* Published sample table. The stdin thread writes `frames` and `channels`
 * first and then stores `data` with release order; the audio thread loads
 * `data` with acquire order, so a non-NULL pointer always comes with valid
 * frames and channels. */
typedef struct {
  _Atomic(float *) data;
  _Atomic uint32_t frames;
  _Atomic uint32_t channels;
} SampleSlot;

static SampleSlot g_slots[MAX_SAMPLES];

/* ------------------------------------------------------------------------ */
/* Command ring (stdin thread -> audio thread)                               */
/* ------------------------------------------------------------------------ */

enum { CMD_PLAY = 1, CMD_CHOKE, CMD_MASTER };

typedef struct {
  int type;
  int32_t sample;   /* play */
  int32_t group;    /* play: choke group this voice belongs to; choke: group */
  int32_t key;      /* play: voice key */
  float gain;       /* play, master */
  float fadeMs;     /* choke */
  uint32_t gen;     /* g_killGen when queued: a play from before an unload is dropped */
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
  uint32_t channels; /* 1 = mono (both sides), 2 = stereo */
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
  uint32_t seenKillGen; /* audio thread's copy of g_killGen */
} Mixer;

static void mixer_init(Mixer *m, uint32_t rate) {
  memset(m->voices, 0, sizeof m->voices);
  m->serial = 0;
  m->rate = rate;
  m->master = m->masterTarget = 1.0f;
  m->masterStep = 0.0f;
  m->masterRampLeft = 0;
  m->seenKillGen = 0;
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
  uint32_t channels = atomic_load_explicit(&g_slots[sampleId].channels, memory_order_relaxed);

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

  /* Pool headroom: keep at most HEADROOM_LIVE live voices (counting the new
   * one) by fading the oldest live voices over 30 ms. The pool then always
   * holds fading voices, so a full pool only ever cuts a fading voice. */
  int liveAll = 0;
  for (int i = 0; i < MAX_VOICES; i++)
    if (m->voices[i].active && !m->voices[i].fading) liveAll++;
  while (liveAll + 1 > HEADROOM_LIVE) {
    Voice *oldest = NULL;
    for (int i = 0; i < MAX_VOICES; i++) {
      Voice *v = &m->voices[i];
      if (v->active && !v->fading && (!oldest || v->serial < oldest->serial)) oldest = v;
    }
    if (!oldest) break;
    voice_fade(m, oldest, STEAL_FADE_MS);
    liveAll--;
  }

  /* Slot: a free one; else the fading voice that is quietest now (gain *
   * fade); else the oldest voice (unreachable with the headroom above). */
  Voice *slot = NULL;
  for (int i = 0; i < MAX_VOICES && !slot; i++)
    if (!m->voices[i].active) slot = &m->voices[i];
  if (!slot) {
    for (int i = 0; i < MAX_VOICES; i++) {
      Voice *v = &m->voices[i];
      if (v->fading && (!slot || v->gain * v->fade < slot->gain * slot->fade)) slot = v;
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
  slot->channels = channels;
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
    const uint32_t ch = v->channels;
    const float *src = v->data + (size_t)v->pos * ch;
    const uint32_t r = ch - 1; /* right-channel offset: 0 for mono */
    float g = v->gain;
    if (!v->fading) {
      for (uint32_t f = 0; f < n; f++) {
        out[2 * f] += src[ch * f] * g;
        out[2 * f + 1] += src[ch * f + r] * g;
      }
    } else {
      float fade = v->fade;
      uint32_t left = v->fadeLeft;
      for (uint32_t f = 0; f < n && left; f++) {
        fade = --left ? fade - v->fadeStep : 0.0f; /* lands on exactly 0 */
        float k = g * fade;
        out[2 * f] += src[ch * f] * k;
        out[2 * f + 1] += src[ch * f + r] * k;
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
  while (ring_pop(r, &c)) {
    /* A play queued before the last kill (unload-all, foreign restart) may name a
     * sample id the next kit reuses: drop it. m->seenKillGen is current here. */
    if (c.type == CMD_PLAY && c.gen != m->seenKillGen) continue;
    mixer_apply(m, &c);
  }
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
static _Atomic int g_lostReported = 0; /* {"event":"stopped"} sent, "started" not yet */
/* Buffer-lifetime handshake with the audio thread. The callback sets
 * g_inCallback, then reads g_killGen; when it changed it kills every voice
 * before touching any. unload_all unpublishes, bumps g_killGen, then waits
 * until g_inCallback is clear before freeing. Both sides use seq_cst, so
 * either the callback sees the new generation or the unloader sees it busy. */
static _Atomic int g_inCallback = 0;
static _Atomic uint32_t g_killGen = 0;
/* Last requested master gain (float bits), re-applied by the callback after
 * the device restarts on its own (g_masterResync). */
static _Atomic uint32_t g_lastMasterBits = 0x3f800000u; /* 1.0f */
static _Atomic int g_masterResync = 0;
/* Self-test hooks (NULL / default in production). */
static void (*g_testAfterGenCheck)(void) = NULL;
static void sample_free_default(float *p, size_t n) { (void)n; free(p); }
static void (*g_sampleFree)(float *, size_t) = sample_free_default;
static Sample g_owned[MAX_SAMPLES]; /* stdin thread's view; frees from here */
static uint64_t g_totalBytes = 0;   /* decoded audio currently held */
static uint64_t g_hotErrors = 0;    /* play/choke/master/line errors sent as events */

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

/* Hot-path commands never get a normal reply; their failures are events. */
static void event_error(const char *cmd, const char *msg) {
  char buf[1024];
  snprintf(buf, sizeof buf, "{\"event\":\"error\",\"cmd\":\"%s\",\"error\":\"", cmd);
  json_escape(buf, sizeof buf - 3, msg);
  strcat(buf, "\"}");
  g_hotErrors++;
  out_line(buf);
}

static float bits_to_float(uint32_t b) { float f; memcpy(&f, &b, sizeof f); return f; }
static uint32_t float_to_bits(float f) { uint32_t b; memcpy(&b, &f, sizeof b); return b; }

/* The callback body, shared by the real device callback and the self-test's
 * fake audio thread. */
static void callback_body(float *out, uint32_t frames) {
  atomic_store(&g_inCallback, 1);                /* seq_cst: before the gen load */
  uint32_t gen = atomic_load(&g_killGen);
  if (gen != g_mixer.seenKillGen) {
    mixer_kill_all(&g_mixer);                    /* voices may point at freed buffers */
    g_mixer.seenKillGen = gen;
  }
  if (g_testAfterGenCheck) g_testAfterGenCheck();
  if (atomic_exchange(&g_masterResync, 0))
    mixer_master(&g_mixer, bits_to_float(atomic_load(&g_lastMasterBits)));
  mixer_process(&g_mixer, &g_ring, out, frames);
  atomic_store_explicit(&g_inCallback, 0, memory_order_release);
}

static void audio_cb(ma_device *d, void *out, const void *in, ma_uint32 frames) {
  (void)d; (void)in;
#ifdef HAVE_SSE_CSR
  _mm_setcsr(_mm_getcsr() | 0x8040); /* flush-to-zero + denormals-are-zero */
#endif
  callback_body((float *)out, frames);
  uint32_t live = 0;
  for (int i = 0; i < MAX_VOICES; i++) live += (uint32_t)g_mixer.voices[i].active;
  atomic_store_explicit(&g_liveVoices, live, memory_order_relaxed);
  atomic_fetch_add_explicit(&g_callbacks, 1, memory_order_relaxed);
  atomic_fetch_add_explicit(&g_framesOut, frames, memory_order_relaxed);
}

/* "stopped" and "started" are each sent once per transition, whichever of
 * the notification callback or the next hot-path command sees it first. */
static void report_stopped(void) {
  if (!atomic_exchange(&g_lostReported, 1)) out_line("{\"event\":\"stopped\"}");
}
static void report_started(void) {
  if (atomic_exchange(&g_lostReported, 0)) {
    /* Restarted after a stop that was not ours: drop stale voices (their
     * tails must not resume) and re-apply the last requested master. */
    atomic_fetch_add(&g_killGen, 1);
    atomic_store(&g_masterResync, 1);
    out_line("{\"event\":\"started\"}");
  }
}

static void notify_cb(const ma_device_notification *n) {
  if (atomic_load(&g_closing)) return;
  if (n->type == ma_device_notification_type_stopped) report_stopped();
  else if (n->type == ma_device_notification_type_started) report_started();
  else if (n->type == ma_device_notification_type_rerouted) out_line("{\"event\":\"rerouted\"}");
}

static void device_close(void) {
  if (!g_devOpen) return;
  atomic_store(&g_closing, 1);
  ma_device_uninit(&g_dev); /* waits for the audio thread to finish */
  g_devOpen = 0;
  atomic_store(&g_closing, 0);
  atomic_store(&g_lostReported, 0);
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

/* Hot-path gate: an open device that stopped without our close (unplugged
 * device chosen by index) drops the command and reports "stopped" once. */
static int device_live(void) {
  if (ma_device_is_started(&g_dev)) { report_started(); return 1; }
  report_stopped();
  return 0;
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
    event_error("play", "usage: play <sampleId> <gain> <group> <voiceKey>");
    return;
  }
  if (id < 0 || id >= MAX_SAMPLES || !g_owned[id].data) { event_error("play", "sample not loaded"); return; }
  if (gain < 0.0f || gain > MAX_GAIN) { event_error("play", "gain out of range"); return; }
  if (!g_devOpen) { event_error("play", "device not open"); return; }
  if (!device_live()) return;
  Cmd c = { .type = CMD_PLAY, .sample = id, .gain = gain, .group = group, .key = key, .gen = atomic_load(&g_killGen) };
  if (!ring_push(&g_ring, &c)) event_error("play", "command queue full");
}

static void cmd_choke(char *args) {
  int32_t group; float ms;
  if (!parse_int(next_tok(&args), &group) || !parse_float(next_tok(&args), &ms) || !no_more(&args) || ms < 0.0f || ms > 60000.0f) {
    event_error("choke", "usage: choke <group> <fadeMs 0..60000>");
    return;
  }
  if (!g_devOpen) return; /* no voices can be sounding */
  if (!device_live()) return;
  Cmd c = { .type = CMD_CHOKE, .group = group, .fadeMs = ms, .gen = atomic_load(&g_killGen) };
  if (!ring_push(&g_ring, &c)) event_error("choke", "command queue full");
}

static void cmd_master(char *args) {
  float gain;
  if (!parse_float(next_tok(&args), &gain) || !no_more(&args) || gain < 0.0f || gain > MAX_GAIN) {
    event_error("master", "usage: master <gain 0..16>");
    return;
  }
  atomic_store(&g_lastMasterBits, float_to_bits(gain)); /* re-applied after a device restart */
  if (!g_devOpen) { g_mixer.master = g_mixer.masterTarget = gain; g_mixer.masterRampLeft = 0; return; }
  if (!device_live()) return;
  Cmd c = { .type = CMD_MASTER, .gain = gain, .gen = atomic_load(&g_killGen) };
  if (!ring_push(&g_ring, &c)) event_error("master", "command queue full");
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
  c.noFixedSizedCallback = MA_TRUE; /* take the device's period as is */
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

static ma_result decoder_open(const char *utf8Path, ma_uint32 channels, ma_decoder *dec, char *err, size_t errCap) {
  ma_decoder_config dc = ma_decoder_config_init(ma_format_f32, channels, ENGINE_RATE);
  ma_result r;
#ifdef _WIN32
  int wlen = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8Path, -1, NULL, 0);
  if (wlen <= 0) { snprintf(err, errCap, "load: path is not valid UTF-8"); return MA_INVALID_ARGS; }
  wchar_t *wpath = malloc((size_t)wlen * sizeof(wchar_t));
  if (!wpath) { snprintf(err, errCap, "out of memory"); return MA_OUT_OF_MEMORY; }
  MultiByteToWideChar(CP_UTF8, 0, utf8Path, -1, wpath, wlen);
  r = ma_decoder_init_file_w(wpath, &dc, dec);
  free(wpath);
#else
  r = ma_decoder_init_file(utf8Path, &dc, dec);
#endif
  if (r != MA_SUCCESS) snprintf(err, errCap, "load: cannot decode: %s", ma_result_description(r));
  return r;
}

/* Decodes a file to float32 at ENGINE_RATE, keeping mono files mono and
 * mixing anything wider than stereo down to stereo. Fails rather than go
 * past `maxBytes`. Returns NULL on failure with `err` set. */
static float *decode_file(const char *utf8Path, uint64_t maxBytes, uint32_t *outFrames, uint32_t *outChannels,
                          char *err, size_t errCap) {
  ma_decoder dec;
  if (decoder_open(utf8Path, 0, &dec, err, errCap) != MA_SUCCESS) return NULL;
  if (dec.outputChannels != 1 && dec.outputChannels != 2) {
    ma_decoder_uninit(&dec);
    if (decoder_open(utf8Path, 2, &dec, err, errCap) != MA_SUCCESS) return NULL;
  }
  const size_t ch = dec.outputChannels;
  size_t maxFrames = (size_t)(maxBytes / (ch * sizeof(float)));
  if (maxFrames > MAX_SAMPLE_FRAMES) maxFrames = MAX_SAMPLE_FRAMES;
  const char *tooBig = maxFrames == MAX_SAMPLE_FRAMES ? "load: sample longer than 5 minutes"
                                                      : "load: over the 2 GB cap for decoded audio; unload-all first";

  ma_uint64 expect = 0;
  ma_decoder_get_length_in_pcm_frames(&dec, &expect);
  size_t cap = expect > 0 && expect < maxFrames ? (size_t)expect + 1024 : ENGINE_RATE;
  if (cap > maxFrames) cap = maxFrames;
  if (cap == 0) { ma_decoder_uninit(&dec); snprintf(err, errCap, "%s", tooBig); return NULL; }
  float *buf = malloc(cap * ch * sizeof(float));
  size_t have = 0;
  ma_result r = MA_SUCCESS;
  while (buf) {
    if (have == cap) {
      if (cap >= maxFrames) {
        /* Full: it is too big only if the file still has audio left. */
        float probe[2];
        ma_uint64 more = 0;
        ma_decoder_read_pcm_frames(&dec, probe, 1, &more);
        if (more == 0) { r = MA_AT_END; break; }
        free(buf); ma_decoder_uninit(&dec); snprintf(err, errCap, "%s", tooBig); return NULL;
      }
      size_t ncap = cap * 2 > maxFrames ? maxFrames : cap * 2;
      float *nb = realloc(buf, ncap * ch * sizeof(float));
      if (!nb) { free(buf); buf = NULL; break; }
      buf = nb; cap = ncap;
    }
    ma_uint64 got = 0;
    r = ma_decoder_read_pcm_frames(&dec, buf + have * ch, cap - have, &got);
    have += (size_t)got;
    if (r != MA_SUCCESS || got == 0) break;
  }
  ma_decoder_uninit(&dec);
  if (!buf) { snprintf(err, errCap, "out of memory"); return NULL; }
  if (r != MA_SUCCESS && r != MA_AT_END) { free(buf); snprintf(err, errCap, "load: decode error: %s", ma_result_description(r)); return NULL; }
  if (have == 0) { free(buf); snprintf(err, errCap, "load: file has no audio"); return NULL; }
  float *shrunk = realloc(buf, have * ch * sizeof(float));
  if (shrunk) buf = shrunk;
  /* Sanitise: no NaN/Inf from a corrupt file, and no denormals. */
  for (size_t i = 0; i < have * ch; i++)
    if (!isfinite(buf[i]) || fabsf(buf[i]) < 1e-15f) buf[i] = 0.0f;
  *outFrames = (uint32_t)have;
  *outChannels = (uint32_t)ch;
  return buf;
}

/* Publishes a decoded buffer in slot `id` (stdin thread). */
static void sample_publish(int id, float *data, uint32_t frames, uint32_t channels) {
  g_owned[id].data = data;
  g_owned[id].frames = frames;
  g_owned[id].channels = channels;
  g_totalBytes += (uint64_t)frames * channels * sizeof(float);
  atomic_store_explicit(&g_slots[id].frames, frames, memory_order_relaxed);
  atomic_store_explicit(&g_slots[id].channels, channels, memory_order_relaxed);
  atomic_store_explicit(&g_slots[id].data, data, memory_order_release);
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
  uint32_t frames = 0, channels = 0;
  float *data = decode_file(path, MAX_TOTAL_BYTES - g_totalBytes, &frames, &channels, err, sizeof err);
  if (!data) { reply_error(err); return; }
  sample_publish(id, data, frames, channels);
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

/* Frees every sample. Unpublishes the slots, bumps the kill generation, and
 * waits until no callback is running: any callback that starts afterwards
 * sees the new generation and kills every voice before it reads one. This
 * holds whatever the device is doing (running, stopped, mid-reroute). */
static int unload_all(void) {
  int count = 0;
  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (g_owned[i].data) count++;
    atomic_store(&g_slots[i].data, NULL);
  }
  if (count == 0) return 0;

  atomic_fetch_add(&g_killGen, 1);               /* seq_cst: before the busy load */
  while (atomic_load(&g_inCallback)) sleep_ms(0); /* a callback lasts < 1 period */
  if (!g_devOpen) mixer_kill_all(&g_mixer);      /* no device: no audio thread at all */

  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (g_owned[i].data) g_sampleFree(g_owned[i].data, (size_t)g_owned[i].frames * g_owned[i].channels);
    g_owned[i].data = NULL;
    g_owned[i].frames = 0;
    g_owned[i].channels = 0;
    atomic_store(&g_slots[i].frames, 0);
  }
  g_totalBytes = 0;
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
  ma_uint32 period = g_devOpen ? g_dev.playback.internalPeriodSizeInFrames : 0;
  ma_uint32 periods = g_devOpen ? g_dev.playback.internalPeriods : 0;
  ma_uint32 rate = g_devOpen ? g_dev.playback.internalSampleRate : 0;
  double ms = rate ? 1000.0 * period * periods / rate : 0.0;
  char buf[512];
  snprintf(buf, sizeof buf,
           "{\"stats\":{\"open\":%s,\"running\":%s,\"callbacks\":%llu,\"frames\":%llu,\"queued\":%u,\"voices\":%u,"
           "\"hotErrors\":%llu,\"periodFrames\":%u,\"periods\":%u,\"sampleRate\":%u,\"bufferMs\":%.2f,\"loadedMB\":%.1f}}",
           g_devOpen ? "true" : "false", audio_running() ? "true" : "false",
           (unsigned long long)atomic_load(&g_callbacks), (unsigned long long)atomic_load(&g_framesOut),
           queued, atomic_load(&g_liveVoices), (unsigned long long)g_hotErrors,
           period, periods, rate, ms, (double)g_totalBytes / (1024.0 * 1024.0));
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

static int st_publish(int id, uint32_t frames, uint32_t channels, float (*gen)(uint32_t f, int ch)) {
  float *d = malloc((size_t)frames * channels * sizeof(float));
  if (!d) return 0;
  for (uint32_t f = 0; f < frames; f++)
    for (uint32_t c = 0; c < channels; c++) d[channels * f + c] = gen(f, (int)c);
  sample_publish(id, d, frames, channels);
  return 1;
}

static float gen_ramp(uint32_t f, int ch) { return (float)(f % 100) / 200.0f * (ch ? -1.0f : 1.0f); }
static float gen_dc(uint32_t f, int ch) { (void)f; (void)ch; return 0.5f; }
static float gen_tiny(uint32_t f, int ch) { (void)f; (void)ch; return 0.001f; }
static float gen_square(uint32_t f, int ch) { return ((f / 24 + (uint32_t)ch) & 1) ? 1.0f : -1.0f; }

static void st_push(Cmd c) {
  c.gen = atomic_load(&g_killGen); /* as cmd_play does */
  ring_push(&g_ring, &c);
}
static void st_play(int id, float gain, int group, int key) {
  st_push((Cmd){ .type = CMD_PLAY, .sample = id, .gain = gain, .group = group, .key = key });
}
static void st_choke(int group, float ms) { st_push((Cmd){ .type = CMD_CHOKE, .group = group, .fadeMs = ms }); }
static int st_active(int key) {
  int n = 0;
  for (int i = 0; i < MAX_VOICES; i++) if (g_mixer.voices[i].active && (key < 0 || g_mixer.voices[i].key == key)) n++;
  return n;
}
static int st_live(int key) {
  int n = 0;
  for (int i = 0; i < MAX_VOICES; i++)
    if (g_mixer.voices[i].active && !g_mixer.voices[i].fading && (key < 0 || g_mixer.voices[i].key == key)) n++;
  return n;
}
static Voice *st_voice(int key) {
  for (int i = 0; i < MAX_VOICES; i++) if (g_mixer.voices[i].active && g_mixer.voices[i].key == key) return &g_mixer.voices[i];
  return NULL;
}
static void st_reset(void) {
  ring_reset(&g_ring);
  mixer_init(&g_mixer, ENGINE_RATE);
  g_mixer.seenKillGen = atomic_load(&g_killGen);
}
static int approx(float a, float b, float tol) { return fabsf(a - b) <= tol; }

#ifdef _WIN32
/* Fake audio thread for the offline unload-all race test. It runs the real
 * callback body back to back, with irregular gaps that mimic a device
 * stopping and restarting. Freed buffers are poisoned (and kept) instead of
 * freed, so any read after "free" shows up as a huge value. */
#define POISON 1.0e30f
static _Atomic int g_fakeStop = 0;
static _Atomic int g_fakeCallbacks = 0;
static _Atomic int g_violations = 0;
static float *g_quarantine[4096];
static int g_quarantined = 0;
static void quarantine_free(float *p, size_t n) {
  for (size_t i = 0; i < n; i++) p[i] = POISON;
  if (g_quarantined < 4096) g_quarantine[g_quarantined++] = p; else free(p);
}
static void after_gen_check(void) { /* no live voice may point at a freed buffer */
  for (int i = 0; i < MAX_VOICES; i++)
    if (g_mixer.voices[i].active && g_mixer.voices[i].data[0] == POISON) atomic_fetch_add(&g_violations, 1);
}
static DWORD WINAPI fake_audio_thread(LPVOID arg) {
  (void)arg;
  static float buf[128 * CHANNELS];
  uint32_t rng = 12345;
  while (!atomic_load(&g_fakeStop)) {
    callback_body(buf, 128);
    for (int s = 0; s < 128 * CHANNELS; s++) if (fabsf(buf[s]) > 0.5f) { atomic_fetch_add(&g_violations, 1); break; }
    atomic_fetch_add(&g_fakeCallbacks, 1);
    rng = rng * 1664525u + 1013904223u;
    uint32_t r = rng >> 24;
    if (r < 1) Sleep(1);          /* "device stopped" for a while */
    else if (r < 64) Sleep(0);    /* reschedule */
  }
  return 0;
}
#endif

static int selftest(void) {
  enum { BLOCK = 128, BIG = ENGINE_RATE * 2 };
  static float out[BIG * CHANNELS];
  const uint32_t stealFrames = (uint32_t)(ENGINE_RATE * STEAL_FADE_MS / 1000.0f); /* 1440 */
  printf("drum-engine selftest\n");

  if (!st_publish(0, 1000, 2, gen_ramp) || !st_publish(1, ENGINE_RATE * 2, 2, gen_dc) ||
      !st_publish(2, ENGINE_RATE, 2, gen_square) || !st_publish(3, 1000, 1, gen_ramp)) {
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

  /* 1b. A play queued before an unload (kill generation bump) must not start
   * after it: it could name a sample id that is reused by the next kit. */
  st_reset();
  st_play(0, 0.5f, -1, 7);                       /* tagged with the old generation */
  atomic_fetch_add(&g_killGen, 1);               /* what unload_all does */
  callback_body(out, BLOCK);
  check(st_active(7) == 0, "a play queued before an unload is dropped (stale kill generation)");
  st_play(0, 0.5f, -1, 8);                       /* tagged with the new generation */
  callback_body(out, BLOCK);
  check(st_active(8) == 1, "a play queued after the unload still plays");
  st_reset();

  /* Same, split across 128-frame callbacks (position carries over). */
  st_reset();
  st_play(0, 0.25f, -1, 1);
  exact = 1;
  for (uint32_t base = 0; base < 1024; base += BLOCK) {
    mixer_process(&g_mixer, &g_ring, out, BLOCK);
    for (uint32_t f = 0; f < BLOCK; f++) {
      uint32_t g = base + f;
      float wl = g < 1000 ? (float)(g % 100) / 200.0f * 0.25f : 0.0f;
      float wr = g < 1000 ? -(float)(g % 100) / 200.0f * 0.25f : 0.0f;
      if (out[2 * f] != wl || out[2 * f + 1] != wr) exact = 0;
    }
  }
  check(exact, "same play rendered in 128-frame blocks is sample-exact on L and R");

  /* Mono sample: same values on both sides. */
  st_reset();
  st_play(3, 0.5f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 1000);
  exact = 1;
  for (uint32_t f = 0; f < 1000; f++) {
    float w = (float)(f % 100) / 200.0f * 0.5f;
    if (out[2 * f] != w || out[2 * f + 1] != w) exact = 0;
  }
  check(exact, "mono sample plays sample * gain exactly on both L and R");

  /* 2. Voice cap: 9 plays on one key -> 8 live, oldest fading. */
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
  mixer_process(&g_mixer, &g_ring, out, stealFrames - 2); /* 1439 frames since the steal */
  check(st_active(7) == 9, "stolen voice is still sounding 1 frame before 30 ms");
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_active(7) == 8, "stolen voice is gone at exactly 30 ms");
  for (int i = 0; i < 20; i++) st_play(1, 0.01f, -1, 7);
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_live(7) == 8, "20 more plays on the key still leave exactly 8 live voices");

  /* Steal fade curve: one voice at DC 0.5, gain 1; 8 silent plays steal it.
   * Linear fade over 1440 frames: frame k (0-based) = 0.5 * (1 - (k+1)/1440). */
  st_reset();
  st_play(1, 1.0f, -1, 3);
  mixer_process(&g_mixer, &g_ring, out, 10);
  for (int i = 0; i < 8; i++) st_play(0, 0.0f, -1, 3);
  mixer_process(&g_mixer, &g_ring, out, stealFrames);
  int mono = 1;
  for (uint32_t f = 1; f < stealFrames; f++) if (out[2 * f] > out[2 * (f - 1)]) mono = 0;
  printf("    steal fade: out[0]=%.6f out[719]=%.6f out[1438]=%.8f out[1439]=%.8f\n", out[0], out[2 * 719], out[2 * 1438], out[2 * 1439]);
  check(mono, "steal fade never steps up");
  check(approx(out[0], 0.5f * (1.0f - 1.0f / 1440.0f), 1e-6f), "steal fade starts one step below 0.5 (no jump)");
  check(approx(out[2 * 719], 0.25f, 1e-4f), "steal fade is at 0.25 halfway (frame 719 of 1440)");
  check(out[2 * 1438] > 0.0f && approx(out[2 * 1438], 0.5f / 1440.0f, 1e-5f), "steal fade is still audible on frame 1438");
  check(out[2 * 1439] == 0.0f && st_active(3) == 0, "steal fade is exactly 0 on frame 1439 and the voice is freed");

  /* 3. Choke: group 4 holds a fresh voice A (gain 0.5) and a voice B (gain 0.5)
   * already fading slowly; group 5 holds C (gain 0.5). Choke 4 over 20 ms. */
  st_reset();
  st_play(1, 0.5f, 4, 12);            /* B */
  st_play(1, 0.5f, 5, 11);            /* C: 0.25 */
  st_choke(4, 1000.0f);               /* B starts a slow 1 s fade */
  mixer_process(&g_mixer, &g_ring, out, 64);
  float bFade = st_voice(12) ? st_voice(12)->fade : -1.0f;
  st_play(1, 0.5f, 4, 10);            /* A, fresh (keeps the sum under the clip knee) */
  mixer_process(&g_mixer, &g_ring, out, 64);
  check(st_voice(12) && st_voice(12)->fading && bFade < 1.0f && bFade > 0.99f, "voice B is already fading slowly before the choke");
  float bBefore = st_voice(12) ? st_voice(12)->fade : 0.0f;
  st_choke(4, 20.0f);
  uint32_t fadeFrames = ENGINE_RATE * 20 / 1000; /* 960 */
  mixer_process(&g_mixer, &g_ring, out, fadeFrames + 100);
  int dec = 1, reached = 1;
  for (uint32_t f = 1; f < fadeFrames; f++) if (out[2 * f] > out[2 * (f - 1)]) dec = 0;
  for (uint32_t f = fadeFrames - 1; f < fadeFrames + 100; f++) if (fabsf(out[2 * f] - 0.25f) > 1e-6f) reached = 0;
  float midWant = 0.25f + (0.25f + 0.25f * bBefore) * 0.5f; /* both fades halfway */
  printf("    choke: out[0]=%.6f out[479]=%.6f (want ~%.6f) out[959]=%.6f\n", out[0], out[2 * 479], midWant, out[2 * 959]);
  check(dec, "choke fade decreases monotonically");
  check(approx(out[2 * 479], midWant, 2e-3f) && out[2 * 479] > 0.25f + 0.2f, "choke is a fade, not a cut: halfway both voices are at about half level");
  check(reached, "both choked voices reach 0 within the 20 ms fade (only group 5 remains)");
  check(st_active(10) == 0 && st_active(12) == 0 && st_active(11) == 1, "both choked voices are freed; the other group's voice is not");
  st_choke(-1, 0.0f);
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_active(11) == 1, "choke -1 (no group) chokes nothing");
  st_choke(5, 0.0f);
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
  check(approx(out[2 * 239], 0.5f * 0.6f, 1e-4f), "master ramp is halfway (0.6) after 5 ms");
  check(rampMono, "master ramp is monotonic");
  check(maxStep < 0.5f * 0.8f / ramp * 1.01f, "master ramp has no step bigger than one ramp increment");
  check(out[2 * (ramp - 1)] == 0.5f * 0.2f && out[2 * (ramp + 49)] == 0.5f * 0.2f, "master reaches exactly 0.2 after 10 ms and holds");

  /* 5. Pool headroom: 64 plays on distinct keys. Live voices stay at 56;
   * the oldest 8 fade over 30 ms. Key 3 has the lowest gain. */
  st_reset();
  for (int i = 0; i < 64; i++) st_play(1, i == 3 ? 0.001f : 0.01f, -1, i);
  mixer_process(&g_mixer, &g_ring, out, 1);
  int oldestFade = 1;
  for (int i = 0; i < 8; i++) if (!st_voice(i) || !st_voice(i)->fading) oldestFade = 0;
  check(st_active(-1) == 64 && st_live(-1) == 56 && oldestFade, "64 plays: 56 live voices, the oldest 8 fading");
  /* Full pool: the 65th play takes the quietest fading voice (gain * fade). */
  st_play(1, 0.01f, -1, 100);
  mixer_process(&g_mixer, &g_ring, out, 1);
  int othersKept = 1;
  for (int i = 0; i < 8; i++) if (i != 3 && !st_voice(i)) othersKept = 0;
  check(st_voice(100) && !st_voice(3) && othersKept, "full pool: the new voice replaces the quietest fading voice (key 3), not the first one");
  check(st_live(-1) == 56 && st_voice(8) && st_voice(8)->fading, "full pool: headroom faded the next-oldest live voice");
  for (int i = 0; i < 200; i++) st_play(1, 0.01f, -1, 1000 + i);
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_live(-1) == 56 && st_active(-1) == 64, "after 200 more plays: still 56 live voices, pool full of fading ones");

  /* 6. 100 simultaneous full-scale plays at gain 4: no NaN, never above 1. */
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

  check(soft_clip(0.8f) == 0.8f && soft_clip(-0.3f) == -0.3f, "soft clip is the identity below 0.8");
  check(soft_clip(1000.0f) <= 1.0f && soft_clip(-1000.0f) >= -1.0f && soft_clip(0.0f / 0.0f) == 0.0f, "soft clip bounds +-1 and maps NaN to 0");

  /* 7. Restart after a stop that was not ours: stale voices are dropped and
   * the last requested master (set while the device was down) is applied. */
  st_reset();
  st_play(1, 1.0f, -1, 1);
  callback_body(out, 16);
  check(st_active(1) == 1, "voice playing before the device loss");
  atomic_store(&g_lastMasterBits, float_to_bits(0.5f)); /* a master sent while down */
  atomic_store(&g_lostReported, 1);
  printf("    (the next line is the engine's own started event)\n");
  report_started();
  st_play(1, 1.0f, -1, 2);
  callback_body(out, 600);
  check(st_active(1) == 0 && st_active(2) == 1, "restart kills the stale voice; a play queued after it sounds");
  check(out[2 * 599] == 0.5f * 0.5f && approx(out[0], 0.5f * (1.0f - 0.5f / 480.0f), 1e-6f),
        "restart re-applies the last master (0.5) with a ramp, not a jump");
  atomic_store(&g_lastMasterBits, float_to_bits(1.0f));

#ifdef _WIN32
  /* 8. unload_all racing a fake audio thread, device "open" (so unload_all
   * may not touch the voices itself). 2000 load/play/unload cycles. */
  for (int i = 0; i < 4; i++) { g_sampleFree(g_owned[i].data, 0); g_owned[i].data = NULL; atomic_store(&g_slots[i].data, NULL); }
  g_totalBytes = 0;
  st_reset();
  g_sampleFree = quarantine_free;
  g_testAfterGenCheck = after_gen_check;
  g_devOpen = 1; /* pretend: no g_dev calls happen in unload_all */
  atomic_store(&g_fakeStop, 0);
  HANDLE th = CreateThread(NULL, 0, fake_audio_thread, NULL, 0, NULL);
  int freedOk = 1;
  uint32_t rng = 777;
  for (int it = 0; it < 2000; it++) {
    if (!st_publish(0, 4800, 1, gen_tiny) || !st_publish(1, 4800, 2, gen_tiny)) { freedOk = 0; break; }
    for (int k = 0; k < 8; k++) st_play(k & 1, 1.0f, -1, it * 8 + k);
    rng = rng * 1664525u + 1013904223u;
    for (volatile uint32_t spin = 0; spin < (rng >> 20); spin++) {}
    if (unload_all() != 2) freedOk = 0;
  }
  int cbBefore = atomic_load(&g_fakeCallbacks);
  while (atomic_load(&g_fakeCallbacks) < cbBefore + 2) Sleep(1); /* let it run past the last unload */
  atomic_store(&g_fakeStop, 1);
  WaitForSingleObject(th, INFINITE);
  CloseHandle(th);
  g_devOpen = 0;
  g_testAfterGenCheck = NULL;
  g_sampleFree = sample_free_default;
  printf("    race: %d fake callbacks, %d buffers poisoned, %d violations\n", atomic_load(&g_fakeCallbacks), g_quarantined, atomic_load(&g_violations));
  check(freedOk && g_quarantined == 4000 && g_totalBytes == 0, "2000 load/play/unload cycles against a running fake callback: every buffer freed");
  check(atomic_load(&g_violations) == 0, "no callback ever read a freed (poisoned) buffer");
  check(st_active(-1) == 0, "no voice is left pointing at a freed buffer");
  for (int i = 0; i < g_quarantined; i++) free(g_quarantine[i]);
  g_quarantined = 0;
  st_publish(0, 1000, 2, gen_ramp);
  atomic_store(&g_slots[0].data, NULL); /* published then hidden, for the next check */
#endif

  /* Unpublished sample: a queued play is ignored by the audio thread. */
  st_reset();
  st_play(0, 1.0f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 4);
  check(st_active(-1) == 0, "play of an unpublished sample is ignored");

  unload_all();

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

#ifdef _WIN32
#define getc_fast _getc_nolock /* stdin is only read by the main thread */
#else
#define getc_fast getc
#endif

/* Reads one line (without the newline) into `line`. Returns its true length
 * (NUL bytes included), -1 at EOF, or -2 for a line that did not fit (the
 * rest of it is consumed). */
static long read_line(char *line, size_t cap) {
  size_t n = 0;
  int ch;
  int overflow = 0;
  while ((ch = getc_fast(stdin)) != EOF && ch != '\n') {
    if (n + 1 < cap) line[n++] = (char)ch;
    else overflow = 1;
  }
  if (ch == EOF && n == 0 && !overflow) return -1;
  if (overflow) return -2;
  line[n] = 0;
  return (long)n;
}

int main(int argc, char **argv) {
  mixer_init(&g_mixer, ENGINE_RATE);
#ifdef _WIN32
  InitializeCriticalSection(&g_outLock);
#endif
  if (argc > 1 && strcmp(argv[1], "--selftest") == 0) return selftest();

#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  static char inbuf[1 << 16];
  setvbuf(stdin, inbuf, _IOFBF, sizeof inbuf);

  ma_backend backends[] = { ma_backend_wasapi };
  g_ctxOk = ma_context_init(backends, 1, NULL, &g_ctx) == MA_SUCCESS;

  static char line[LINE_MAX_BYTES];
  int quit = 0;
  while (!quit) {
    long got = read_line(line, sizeof line);
    if (got == -1) break; /* EOF: the parent is gone */
    if (got == -2) { event_error("line", "line too long"); continue; }
    size_t len = (size_t)got;
    if (len && line[len - 1] == '\r') line[--len] = 0;
    if (strlen(line) != len) { event_error("line", "line contains a NUL byte"); continue; }
    quit = dispatch(line);
  }
  shutdown_engine();
  return 0;
}
