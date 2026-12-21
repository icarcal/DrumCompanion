const FONTS_URL = 'https://fonts.googleapis.com/css2?family=Sora:wght@300;400;600&family=Teko:wght@500;600&display=swap';

export function loadFonts(): void {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FONTS_URL;
  document.head.append(link);
}

export async function nextFrames(count: number): Promise<void> {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
}

export function hideSplash(): void {
  document.getElementById('splash')?.remove();
}
