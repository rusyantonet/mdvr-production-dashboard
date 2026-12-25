/**
 * Shared top-down realistic car SVG marker builder untuk Leaflet maps
 * (Live Fleet Location & Tracking History Playback).
 *
 * Orientasi SVG menghadap Utara (0° / atas) agar transform: rotate(headingDeg)
 * selaras 100% dengan arah kompas GPS (0°=U, 90°=T, 180°=S, 270°=B).
 */

export function buildTopDownCarSvg(bodyColor: string, widthPx = 22, heightPx = 38): string {
  return `
    <svg width="${widthPx}" height="${heightPx}" viewBox="0 0 64 112" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;overflow:visible;">
      <!-- Spion kiri & kanan (swept-back wing mirrors) -->
      <path d="M12 37 C7 36 3.5 38.5 3 41 C2.6 43 5 44.5 9 43.5 L12.5 42.5 Z" fill="${bodyColor}" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M52 37 C57 36 60.5 38.5 61 41 C61.4 43 59 44.5 55 43.5 L51.5 42.5 Z" fill="${bodyColor}" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
      <!-- Bodi mobil tampak atas aerodinamis -->
      <path d="M21 6 C27 3.5 37 3.5 43 6 C50 9 53 16 53 26 L53 86 C53 96 50.5 103 44 106 C38 108.5 26 108.5 20 106 C13.5 103 11 96 11 86 L11 26 C11 16 14 9 21 6 Z" fill="${bodyColor}" stroke="#ffffff" stroke-width="2.4" stroke-linejoin="round"/>
      <!-- Lampu depan kiri & kanan melengkung -->
      <path d="M15.2 20.5 C16.2 13.8 19.6 10.2 24.8 9.2 C21.8 13.2 18.8 17.2 15.2 20.5 Z" fill="#ffffff" fill-opacity="0.95"/>
      <path d="M48.8 20.5 C47.8 13.8 44.4 10.2 39.2 9.2 C42.2 13.2 45.2 17.2 48.8 20.5 Z" fill="#ffffff" fill-opacity="0.95"/>
      <!-- Kaca depan melengkung -->
      <path d="M19.5 34.5 C26.5 30.8 37.5 30.8 44.5 34.5 C45.8 35.2 46.2 36.6 45.8 38.2 L43.2 48.5 C42.8 49.8 41.6 50.6 40.2 50.4 C35 49.6 29 49.6 23.8 50.4 C22.4 50.6 21.2 49.8 20.8 48.5 L18.2 38.2 C17.8 36.6 18.2 35.2 19.5 34.5 Z" fill="#f8fafc" fill-opacity="0.93"/>
      <!-- Kaca samping kiri (depan & belakang dipisah pilar-B) -->
      <path d="M14.2 42.5 L16.8 44.8 L17.4 61.5 L14.4 61.2 C13.9 55 13.9 48.5 14.2 42.5 Z" fill="#f8fafc" fill-opacity="0.9"/>
      <path d="M14.4 64.8 L17.4 64.5 L16.8 81.2 L14.2 83.2 C13.9 77.2 13.9 70.8 14.4 64.8 Z" fill="#f8fafc" fill-opacity="0.9"/>
      <!-- Kaca samping kanan (depan & belakang dipisah pilar-B) -->
      <path d="M49.8 42.5 L47.2 44.8 L46.6 61.5 L49.6 61.2 C50.1 55 50.1 48.5 49.8 42.5 Z" fill="#f8fafc" fill-opacity="0.9"/>
      <path d="M49.6 64.8 L46.6 64.5 L47.2 81.2 L49.8 83.2 C50.1 77.2 50.1 70.8 49.6 64.8 Z" fill="#f8fafc" fill-opacity="0.9"/>
      <!-- Kaca belakang melengkung -->
      <path d="M21.5 85.2 C28.2 86.2 35.8 86.2 42.5 85.2 C43.8 85 44.8 86 44.6 87.3 L43.2 96.4 C42.9 97.8 41.7 98.9 40.2 99.2 C34.8 100.2 29.2 100.2 23.8 99.2 C22.3 98.9 21.1 97.8 20.8 96.4 L19.4 87.3 C19.2 86 20.2 85 21.5 85.2 Z" fill="#f8fafc" fill-opacity="0.93"/>
    </svg>
  `;
}
