import React, { useEffect, useRef } from 'react';

interface Point {
  x: number;
  y: number;
}

interface BrandPendulumLoaderProps {
  className?: string;
}

// Ruang kerja persegi 740x740 menjamin jangkauan penuh 360 derajat (L2+L3+L4+radius = ~309) tidak pernah terpotong di sisi mana pun saat diayun atau di-kick
const BASE_SIZE = 740;

// Golden Ratio Proportional Scales (phi progression) dari iconPlay.ts
const SPHERE_SCALES = {
  pivot: 322.848,
  emerald: 199.531,
  amber: 123.317,
  skyCyan: 123.317,
  navy: 76.214,
};

const RIGID_OFFSET = Math.PI * 0.72;
const MAX_TRAIL = 70;
const MAX_SAFE_OMEGA = 10;

// 3x3 Matrix Solver (Cramer's Rule) untuk sistem 3-DOF Lagrangian
function solve3x3(A: number[][], B: number[]): [number, number, number] {
  const det =
    A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
    A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
    A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);

  if (Math.abs(det) < 1e-8) return [0, 0, 0];

  const d0 =
    B[0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
    A[0][1] * (B[1] * A[2][2] - A[1][2] * B[2]) +
    A[0][2] * (B[1] * A[2][1] - A[1][1] * B[2]);
  const d1 =
    A[0][0] * (B[1] * A[2][2] - A[1][2] * B[2]) -
    B[0] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
    A[0][2] * (A[1][0] * B[2] - B[1] * A[2][0]);
  const d2 =
    A[0][0] * (A[1][1] * B[2] - B[1] * A[2][1]) -
    A[0][1] * (A[1][0] * B[2] - B[1] * A[2][0]) +
    B[0] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);

  return [d0 / det, d1 / det, d2 / det];
}

// Preload logo MineSafeDrive sekali di memori agar pivot langsung tajam di frame pertama
let cachedBrandLogo: HTMLImageElement | null = null;
let cachedBrandLogoReady = false;

function getBrandLogoImage(): HTMLImageElement | null {
  if (typeof window === 'undefined') return null;
  if (!cachedBrandLogo) {
    const img = new Image();
    img.src = '/icons/logo.png';
    img.onload = () => {
      cachedBrandLogoReady = true;
    };
    cachedBrandLogo = img;
  }
  return cachedBrandLogoReady && cachedBrandLogo.naturalWidth > 0 ? cachedBrandLogo : null;
}

if (typeof window !== 'undefined') {
  getBrandLogoImage();
}

// Gambar emblem logo MineSafeDrive sebagai Pivot Utama
function drawBrandShieldPivot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  scale: number
): void {
  ctx.save();

  // Outer ambient glow bernuansa MineSafeDrive (Ocean Blue + Coral Red)
  const glow = ctx.createRadialGradient(x, y, radius * 0.7, x, y, radius * 1.6);
  glow.addColorStop(0, 'rgba(9, 77, 130, 0.38)');
  glow.addColorStop(0.55, 'rgba(255, 83, 83, 0.16)');
  glow.addColorStop(1, 'rgba(9, 77, 130, 0)');
  ctx.beginPath();
  ctx.arc(x, y, radius * 1.6, 0, Math.PI * 2);
  ctx.fillStyle = glow;
  ctx.fill();

  // Pearl-white medallion circle agar warna Navy + Coral Red logo MineSafeDrive tampil sangat tajam
  const bgGrad = ctx.createRadialGradient(
    x - radius * 0.25,
    y - radius * 0.25,
    radius * 0.1,
    x,
    y,
    radius
  );
  bgGrad.addColorStop(0, '#ffffff');
  bgGrad.addColorStop(0.85, '#f8fafc');
  bgGrad.addColorStop(1, '#e2e8f0');

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = bgGrad;
  ctx.fill();

  // Ring tepi dual-accent (biru-merah halus)
  const rimGrad = ctx.createLinearGradient(x - radius, y - radius, x + radius, y + radius);
  rimGrad.addColorStop(0, '#0b5a96');
  rimGrad.addColorStop(0.5, '#ffffff');
  rimGrad.addColorStop(1, '#ff5353');
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(1.5, 2.8 * scale);
  ctx.strokeStyle = rimGrad;
  ctx.stroke();

  // Gambar logo MineSafeDrive di tengah medallion
  const logoImg = getBrandLogoImage();
  if (logoImg) {
    const maxDraw = radius * 1.38;
    const ratio = Math.min(maxDraw / logoImg.naturalWidth, maxDraw / logoImg.naturalHeight);
    const dw = logoImg.naturalWidth * ratio;
    const dh = logoImg.naturalHeight * ratio;
    ctx.drawImage(logoImg, x - dw / 2, y - dh / 2 + radius * 0.03, dw, dh);
  } else {
    // Fallback vector shield sederhana selama 1-2 frame awal jika image belum selesai decode
    const r = radius * 0.52;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r * 0.8, y - r * 0.65);
    ctx.lineTo(x + r * 0.8, y + r * 0.1);
    ctx.quadraticCurveTo(x + r * 0.7, y + r * 0.78, x, y + r);
    ctx.quadraticCurveTo(x - r * 0.7, y + r * 0.78, x - r * 0.8, y + r * 0.1);
    ctx.lineTo(x - r * 0.8, y - r * 0.65);
    ctx.closePath();
    ctx.lineWidth = Math.max(2, 4 * scale);
    ctx.strokeStyle = '#094d82';
    ctx.stroke();
  }

  ctx.restore();
}

export const BrandPendulumLoader: React.FC<BrandPendulumLoaderProps> = ({ className = '' }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Palet disesuaikan dengan brand MineSafeDrive (Ocean Blue, Deep Navy, Safety Coral Red, Sky)
    const COLORS = {
      brandBlue: '#0b5a96',
      navy: '#0f172a',
      brandRed: '#ff5353',
      skyCyan: '#38bdf8',
      arm: '#64748b',
      hingeRing: '#ffffff',
    };

    // State fisika tetap persisten saat container di-resize
    let width = 360;
    let height = 360;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    let theta1 = Math.PI * 0.65;
    let theta2 = Math.PI * 0.85;
    let theta3 = Math.PI * 1.1;
    let omega1 = 0;
    let omega2 = 0;
    let omega3 = 0;

    const trail: Point[] = [];
    let kickRight = false;
    let isHovered = false;
    let rafId = 0;

    const updateDimensions = () => {
      const nextSize = Math.max(
        240,
        Math.round(container.clientWidth || container.getBoundingClientRect().width || 360)
      );
      const nextWidth = nextSize;
      const nextHeight = nextSize;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

      if (
        nextWidth !== width ||
        nextHeight !== height ||
        nextDpr !== dpr ||
        canvas.width !== Math.round(nextWidth * nextDpr)
      ) {
        width = nextWidth;
        height = nextHeight;
        dpr = nextDpr;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
        trail.length = 0;
      }
    };

    const kickSystem = () => {
      if (kickRight) {
        omega3 += (Math.random() - 0.5) * 0.4 + 0.3;
      } else {
        omega3 -= (Math.random() - 0.5) * 0.4 + 0.3;
      }
      kickRight = !kickRight;
    };

    const onMouseEnter = () => {
      isHovered = true;
    };
    const onMouseLeave = () => {
      isHovered = false;
    };
    const onClick = () => {
      kickSystem();
    };

    canvas.addEventListener('mouseenter', onMouseEnter);
    canvas.addEventListener('mouseleave', onMouseLeave);
    canvas.addEventListener('click', onClick);

    const resizeObserver = new ResizeObserver(() => {
      updateDimensions();
    });
    resizeObserver.observe(container);
    updateDimensions();

    const m1 = 12;
    const m3 = 8;
    const m4 = 10;
    const m5 = 16;

    const updatePhysics = (dt: number, scale: number) => {
      const L1 = 140 * scale;
      const L2 = 110 * scale;
      const L3 = 85 * scale;
      const L4 = 95 * scale;
      const g = 0.5 * scale;

      const t12 = theta1 - theta2;
      const t13 = theta1 - theta3;
      const t23 = theta2 - theta3;

      const M11 = m1 * L1 * L1 + (m3 + m4 + m5) * L2 * L2;
      const M12 = (m4 + m5) * L2 * L3 * Math.cos(t12);
      const M13 = m5 * L2 * L4 * Math.cos(t13);

      const M21 = M12;
      const M22 = (m4 + m5) * L3 * L3;
      const M23 = m5 * L3 * L4 * Math.cos(t23);

      const M31 = M13;
      const M32 = M23;
      const M33 = m5 * L4 * L4;

      const A = [
        [M11, M12, M13],
        [M21, M22, M23],
        [M31, M32, M33],
      ];

      const F1 =
        -g * (m1 * L1 * Math.sin(theta1 - RIGID_OFFSET) + (m3 + m4 + m5) * L2 * Math.sin(theta1)) -
        (m4 + m5) * L2 * L3 * omega2 * omega2 * Math.sin(t12) -
        m5 * L2 * L4 * omega3 * omega3 * Math.sin(t13);

      const F2 =
        -g * (m4 + m5) * L3 * Math.sin(theta2) +
        (m4 + m5) * L2 * L3 * omega1 * omega1 * Math.sin(t12) -
        m5 * L3 * L4 * omega3 * omega3 * Math.sin(t23);

      const F3 =
        -g * m5 * L4 * Math.sin(theta3) +
        m5 * L2 * L4 * omega1 * omega1 * Math.sin(t13) +
        m5 * L3 * L4 * omega2 * omega2 * Math.sin(t23);

      const [alpha1, alpha2, alpha3] = solve3x3(A, [F1, F2, F3]);

      omega1 += alpha1 * dt;
      omega2 += alpha2 * dt;
      omega3 += alpha3 * dt;

      omega1 *= 0.9993;
      omega2 *= 0.9993;
      omega3 *= 0.9993;

      theta1 += omega1 * dt;
      theta2 += omega2 * dt;
      theta3 += omega3 * dt;

      const isTooFast =
        Math.abs(omega1) > MAX_SAFE_OMEGA ||
        Math.abs(omega2) > MAX_SAFE_OMEGA ||
        Math.abs(omega3) > MAX_SAFE_OMEGA;

      const isCorrupted =
        Number.isNaN(theta1) || Number.isNaN(theta2) || Number.isNaN(theta3);

      if (isTooFast || isCorrupted) {
        omega1 = 0;
        omega2 = 0;
        omega3 = 0;
        if (isCorrupted) {
          theta1 = Math.PI * 0.65;
          theta2 = Math.PI * 0.85;
          theta3 = Math.PI * 1.1;
        }
      }
    };

    const drawArm = (x1: number, y1: number, x2: number, y2: number, lineW: number, scale: number) => {
      ctx.beginPath();
      ctx.strokeStyle = COLORS.arm;
      ctx.lineWidth = Math.max(1.5, lineW * scale);
      ctx.lineCap = 'round';
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };

    const drawSphere = (
      x: number,
      y: number,
      radius: number,
      color: string,
      scale: number,
      hasHingeRing = false
    ) => {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      if (hasHingeRing) {
        ctx.beginPath();
        ctx.arc(x, y, radius + 3 * scale, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1, 2 * scale);
        ctx.strokeStyle = COLORS.hingeRing;
        ctx.stroke();
      }

      // 3D Specular Highlight
      ctx.beginPath();
      ctx.arc(x - radius * 0.35, y - radius * 0.35, radius * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.fill();
    };

    const drawTrail = (scale: number) => {
      for (let i = 0; i < trail.length - 1; i++) {
        const progress = i / trail.length;
        const alpha = progress * 0.65;
        ctx.beginPath();
        ctx.strokeStyle = `rgba(56, 189, 248, ${alpha})`;
        ctx.lineWidth = Math.max(1.2, (1.5 + progress * 2.5) * scale);
        ctx.lineCap = 'round';
        ctx.moveTo(trail[i].x, trail[i].y);
        ctx.lineTo(trail[i + 1].x, trail[i + 1].y);
        ctx.stroke();
      }
    };

    const drawHoverText = (scale: number) => {
      const text = 'Click to kick';
      const fontSize = Math.max(10, Math.round(13 * scale));
      ctx.font = `600 ${fontSize}px 'Plus Jakarta Sans', 'Inter', sans-serif`;

      const textWidth = ctx.measureText(text).width;
      const paddingX = Math.max(8, 14 * scale);
      const paddingY = Math.max(4, 7 * scale);
      const rectWidth = textWidth + paddingX * 2;
      const rectHeight = fontSize + paddingY * 2;
      const rectX = (width - rectWidth) / 2;
      const rectY = Math.max(8, 16 * scale);

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(rectX, rectY, rectWidth, rectHeight, Math.max(8, 14 * scale));
      ctx.fillStyle = 'rgba(2, 132, 199, 0.92)';
      ctx.fill();

      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, width / 2, rectY + rectHeight / 2);
      ctx.restore();
    };

    const render = () => {
      const scale = Math.min(width, height) / BASE_SIZE;
      const sphereFactor = 0.15 * scale;
      const pivotX = width / 2;
      const pivotY = height * 0.48;
      const pivotRadius = SPHERE_SCALES.pivot * sphereFactor;

      const L1 = 140 * scale;
      const L2 = 110 * scale;
      const L3 = 85 * scale;
      const L4 = 95 * scale;

      for (let i = 0; i < 4; i++) {
        updatePhysics(0.25, scale);
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const emeraldX = pivotX + L1 * Math.sin(theta1 - RIGID_OFFSET);
      const emeraldY = pivotY + L1 * Math.cos(theta1 - RIGID_OFFSET);

      const navyX = pivotX + L2 * Math.sin(theta1);
      const navyY = pivotY + L2 * Math.cos(theta1);

      const amberX = navyX + L3 * Math.sin(theta2);
      const amberY = navyY + L3 * Math.cos(theta2);

      const cyanX = amberX + L4 * Math.sin(theta3);
      const cyanY = amberY + L4 * Math.cos(theta3);

      trail.push({ x: cyanX, y: cyanY });
      if (trail.length > MAX_TRAIL) trail.shift();

      // 1. Trail
      drawTrail(scale);

      // 2. Mechanical Arms
      drawArm(emeraldX, emeraldY, pivotX, pivotY, 16, scale);
      drawArm(pivotX, pivotY, navyX, navyY, 14, scale);
      drawArm(navyX, navyY, amberX, amberY, 11, scale);
      drawArm(amberX, amberY, cyanX, cyanY, 9, scale);

      // 3. Spheres & MineSafeDrive Logo Pivot
      drawSphere(emeraldX, emeraldY, SPHERE_SCALES.emerald * sphereFactor, COLORS.brandBlue, scale);
      drawBrandShieldPivot(ctx, pivotX, pivotY, pivotRadius, scale);

      drawSphere(navyX, navyY, SPHERE_SCALES.navy * sphereFactor, COLORS.navy, scale, true);
      drawSphere(amberX, amberY, SPHERE_SCALES.amber * sphereFactor, COLORS.brandRed, scale, true);
      drawSphere(cyanX, cyanY, SPHERE_SCALES.skyCyan * sphereFactor, COLORS.skyCyan, scale);

      // 4. Hover badge
      if (isHovered) {
        drawHoverText(scale);
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      canvas.removeEventListener('mouseenter', onMouseEnter);
      canvas.removeEventListener('mouseleave', onMouseLeave);
      canvas.removeEventListener('click', onClick);
    };
  }, []);

  return (
    <div ref={containerRef} className={`w-full select-none ${className}`}>
      <canvas
        ref={canvasRef}
        className="block w-full cursor-pointer"
        aria-label="Animasi loading mekanik logo MineSafeDrive"
      />
    </div>
  );
};
