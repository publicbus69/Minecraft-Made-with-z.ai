'use client';

import { useEffect, useRef } from 'react';
import type { Game } from '@/game/engine';

export default function Home() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let game: Game | null = null;
    let disposed = false;
    let cleanup: (() => void) | null = null;

    import('@/game/engine')
      .then(({ Game: G }) => {
        if (disposed || !containerRef.current) return;
        game = new G(containerRef.current);
        cleanup = () => {
          game?.dispose();
          game = null;
        };
      })
      .catch((e: unknown) => {
        console.error('Voxelcraft failed to start:', e);
        if (containerRef.current && !disposed) {
          const msg = containerRef.current.querySelector('[data-err]') ?? document.createElement('div');
          msg.setAttribute('data-err', '1');
          msg.className = 'absolute inset-0 flex items-center justify-center text-red-400 font-mono text-xs p-8 text-center';
          msg.textContent = 'Failed to start: ' + String(e);
          containerRef.current.appendChild(msg);
        }
      });

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  return (
    <main
      ref={containerRef}
      className="fixed inset-0 overflow-hidden bg-[#0a0f1a] select-none"
      aria-label="Voxelcraft 3D voxel sandbox game"
    />
  );
}
