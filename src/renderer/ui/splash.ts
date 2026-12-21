export async function nextFrames(count: number): Promise<void> {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
}

export function hideSplash(): void {
  document.getElementById('splash')?.remove();
}
