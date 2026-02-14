import { DrumKitRenderer } from '../drum-kit-renderer';
import { DRUM_PIECE_VISUALS } from '../drum-pieces';
import type { DrumPieceId } from '../drum-types';

const ALL_PIECE_IDS: DrumPieceId[] = [
  'kick',
  'snare',
  'hihat-closed',
  'hihat-open',
  'hihat-pedal',
  'tom-high',
  'tom-mid',
  'tom-low',
  'crash',
  'ride',
];

describe('DrumKitRenderer', () => {
  let container: HTMLElement;
  let renderer: DrumKitRenderer;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new DrumKitRenderer(container);
  });

  afterEach(() => {
    renderer.destroy();
    document.body.removeChild(container);
  });

  describe('SVG creation', () => {
    it('creates an SVG element inside the container', () => {
      renderer.render();
      const svg = container.querySelector('svg');
      expect(svg).not.toBeNull();
    });

    it('sets the viewBox to "0 0 1000 800"', () => {
      renderer.render();
      const svg = container.querySelector('svg');
      expect(svg?.getAttribute('viewBox')).toBe('0 0 1000 800');
    });
  });

  describe('drum piece rendering', () => {
    it('renders all 10 drum pieces as ellipses', () => {
      renderer.render();
      const ellipses = container.querySelectorAll('ellipse');
      expect(ellipses.length).toBe(10);
    });

    it('each ellipse has the drum-piece CSS class', () => {
      renderer.render();
      const ellipses = container.querySelectorAll('ellipse.drum-piece');
      expect(ellipses.length).toBe(10);
    });

    it('each ellipse has a data-piece-id attribute matching a DrumPieceId', () => {
      renderer.render();
      const ellipses = container.querySelectorAll('ellipse.drum-piece');
      const ids = Array.from(ellipses).map((el) =>
        el.getAttribute('data-piece-id')
      );
      expect(ids).toEqual(expect.arrayContaining(ALL_PIECE_IDS));
      expect(ALL_PIECE_IDS).toEqual(expect.arrayContaining(ids as string[]));
    });

    it('each piece has a text label', () => {
      renderer.render();
      const labels = container.querySelectorAll('text.drum-label');
      expect(labels.length).toBe(10);
    });

    it('labels contain the display name of each piece', () => {
      renderer.render();
      const labels = container.querySelectorAll('text.drum-label');
      const labelTexts = Array.from(labels).map((el) => el.textContent);

      for (const visual of DRUM_PIECE_VISUALS) {
        expect(labelTexts).toContain(visual.label);
      }
    });
  });

  describe('hit() method', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('adds .hit class to the correct piece ellipse', () => {
      renderer.render();
      renderer.hit('snare', 100);

      const snareEllipse = container.querySelector(
        'ellipse[data-piece-id="snare"]'
      );
      expect(snareEllipse?.classList.contains('hit')).toBe(true);
    });

    it('does not add .hit class to other pieces', () => {
      renderer.render();
      renderer.hit('snare', 100);

      const kickEllipse = container.querySelector(
        'ellipse[data-piece-id="kick"]'
      );
      expect(kickEllipse?.classList.contains('hit')).toBe(false);
    });

    it('sets --hit-intensity CSS custom property based on velocity', () => {
      renderer.render();
      renderer.hit('kick', 127);

      const kickEllipse = container.querySelector(
        'ellipse[data-piece-id="kick"]'
      ) as SVGEllipseElement;
      const intensity = kickEllipse.style.getPropertyValue('--hit-intensity');
      expect(intensity).toBe('1');
    });

    it('calculates --hit-intensity as velocity / 127', () => {
      renderer.render();
      renderer.hit('tom-high', 64);

      const ellipse = container.querySelector(
        'ellipse[data-piece-id="tom-high"]'
      ) as SVGEllipseElement;
      const intensity = parseFloat(
        ellipse.style.getPropertyValue('--hit-intensity')
      );
      expect(intensity).toBeCloseTo(64 / 127, 2);
    });

    it('sets --hit-intensity to 0 for velocity 0', () => {
      renderer.render();
      renderer.hit('ride', 0);

      const ellipse = container.querySelector(
        'ellipse[data-piece-id="ride"]'
      ) as SVGEllipseElement;
      const intensity = ellipse.style.getPropertyValue('--hit-intensity');
      expect(intensity).toBe('0');
    });

    it('removes .hit class after 200ms', () => {
      renderer.render();
      renderer.hit('snare', 100);

      const snareEllipse = container.querySelector(
        'ellipse[data-piece-id="snare"]'
      );
      expect(snareEllipse?.classList.contains('hit')).toBe(true);

      jest.advanceTimersByTime(200);

      expect(snareEllipse?.classList.contains('hit')).toBe(false);
    });

    it('does not remove .hit class before 200ms', () => {
      renderer.render();
      renderer.hit('crash', 80);

      const ellipse = container.querySelector(
        'ellipse[data-piece-id="crash"]'
      );

      jest.advanceTimersByTime(199);
      expect(ellipse?.classList.contains('hit')).toBe(true);

      jest.advanceTimersByTime(1);
      expect(ellipse?.classList.contains('hit')).toBe(false);
    });

    it('handles concurrent hits on different pieces independently', () => {
      renderer.render();

      renderer.hit('kick', 127);
      jest.advanceTimersByTime(100);
      renderer.hit('snare', 90);

      const kickEllipse = container.querySelector(
        'ellipse[data-piece-id="kick"]'
      );
      const snareEllipse = container.querySelector(
        'ellipse[data-piece-id="snare"]'
      );

      // At t=100ms: kick has been hit for 100ms, snare just hit
      expect(kickEllipse?.classList.contains('hit')).toBe(true);
      expect(snareEllipse?.classList.contains('hit')).toBe(true);

      // At t=200ms: kick animation ends (200ms since kick hit), snare still active
      jest.advanceTimersByTime(100);
      expect(kickEllipse?.classList.contains('hit')).toBe(false);
      expect(snareEllipse?.classList.contains('hit')).toBe(true);

      // At t=300ms: snare animation ends (200ms since snare hit)
      jest.advanceTimersByTime(100);
      expect(snareEllipse?.classList.contains('hit')).toBe(false);
    });

    it('handles rapid re-hits on the same piece', () => {
      renderer.render();

      renderer.hit('hihat-closed', 100);
      jest.advanceTimersByTime(50);
      renderer.hit('hihat-closed', 80);

      const ellipse = container.querySelector(
        'ellipse[data-piece-id="hihat-closed"]'
      );

      // Should still have .hit after the re-hit
      expect(ellipse?.classList.contains('hit')).toBe(true);

      // After 200ms from re-hit (250ms total), should be cleared
      jest.advanceTimersByTime(200);
      expect(ellipse?.classList.contains('hit')).toBe(false);
    });

    it('does nothing for an unknown piece ID', () => {
      renderer.render();
      // Should not throw
      expect(() => {
        renderer.hit('unknown-piece' as DrumPieceId, 100);
      }).not.toThrow();
    });
  });

  describe('destroy()', () => {
    it('removes the SVG from the container', () => {
      renderer.render();
      expect(container.querySelector('svg')).not.toBeNull();

      renderer.destroy();
      expect(container.querySelector('svg')).toBeNull();
    });

    it('clears the internal pieces map', () => {
      renderer.render();
      renderer.destroy();

      // After destroy, hit should not throw
      expect(() => {
        renderer.hit('kick', 100);
      }).not.toThrow();
    });
  });
});

describe('DRUM_PIECE_VISUALS', () => {
  it('defines visual properties for all 10 drum pieces', () => {
    expect(DRUM_PIECE_VISUALS).toHaveLength(10);
  });

  it('includes every DrumPieceId', () => {
    const ids = DRUM_PIECE_VISUALS.map((v) => v.id);
    expect(ids).toEqual(expect.arrayContaining(ALL_PIECE_IDS));
    expect(ALL_PIECE_IDS).toEqual(expect.arrayContaining(ids));
  });

  it('all pieces have valid coordinates within the viewBox', () => {
    for (const visual of DRUM_PIECE_VISUALS) {
      expect(visual.cx).toBeGreaterThanOrEqual(0);
      expect(visual.cx).toBeLessThanOrEqual(1000);
      expect(visual.cy).toBeGreaterThanOrEqual(0);
      expect(visual.cy).toBeLessThanOrEqual(800);
    }
  });

  it('all pieces have positive radii', () => {
    for (const visual of DRUM_PIECE_VISUALS) {
      expect(visual.rx).toBeGreaterThan(0);
      expect(visual.ry).toBeGreaterThan(0);
    }
  });

  it('all pieces have a hex color string', () => {
    for (const visual of DRUM_PIECE_VISUALS) {
      expect(visual.color).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it('all pieces have a non-empty label', () => {
    for (const visual of DRUM_PIECE_VISUALS) {
      expect(visual.label.length).toBeGreaterThan(0);
    }
  });

  it('hi-hat is on the right side (audience perspective)', () => {
    const hihatClosed = DRUM_PIECE_VISUALS.find(
      (v) => v.id === 'hihat-closed'
    );
    const hihatOpen = DRUM_PIECE_VISUALS.find((v) => v.id === 'hihat-open');
    expect(hihatClosed!.cx).toBeGreaterThan(500);
    expect(hihatOpen!.cx).toBeGreaterThan(500);
  });

  it('ride is on the left side (audience perspective)', () => {
    const ride = DRUM_PIECE_VISUALS.find((v) => v.id === 'ride');
    expect(ride!.cx).toBeLessThan(500);
  });

  it('kick is at the bottom center', () => {
    const kick = DRUM_PIECE_VISUALS.find((v) => v.id === 'kick');
    expect(kick!.cx).toBeGreaterThan(350);
    expect(kick!.cx).toBeLessThan(650);
    expect(kick!.cy).toBeGreaterThan(500);
  });
});
