import { ManagedCanvasLoop } from './motion/canvas-loop';

export function initProjectMonitors(): void {
  const grids = Array.from(document.querySelectorAll<HTMLElement>('[data-dvr-matrix]'));
  for (const grid of grids) {
    if (grid.dataset.bound === 'true') continue;
    grid.dataset.bound = 'true';

    const loops: ManagedCanvasLoop[] = [];

    const graph = grid.querySelector<HTMLCanvasElement>('[data-feed-canvas="sysgraph"]');
    if (graph) {
      const points = [[34, 55], [98, 32], [98, 78], [164, 20], [164, 55], [164, 90], [226, 40], [226, 72]];
      const links = [[0, 1], [0, 2], [1, 3], [1, 4], [2, 4], [2, 5], [3, 6], [4, 6], [4, 7], [5, 7]];
      const edges = new Path2D();
      for (const [from, to] of links) {
        edges.moveTo(points[from][0], points[from][1]);
        edges.lineTo(points[to][0], points[to][1]);
      }
      // One continuous path keeps the pulses in phase across the selected nodes.
      const route = new Path2D();
      route.moveTo(points[0][0], points[0][1]);
      for (const i of [1, 4, 7]) route.lineTo(points[i][0], points[i][1]);
      const phosphor = getComputedStyle(graph).getPropertyValue('--phosphor').trim();
      const statusBadge = grid.querySelector<HTMLElement>('[data-feed-raf="sysgraph"]');
      loops.push(new ManagedCanvasLoop(graph, (ctx, time) => {
        ctx.fillStyle = '#030705';
        ctx.fillRect(0, 0, graph.width, graph.height);
        ctx.strokeStyle = '#26845d';
        ctx.stroke(edges);

        // Pixel rendition of SysGraph's 16 px highlight cycle at 42 px/s.
        ctx.save();
        ctx.strokeStyle = phosphor;
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.45;
        ctx.stroke(route);
        ctx.globalAlpha = 1;
        ctx.setLineDash([9, 7]);
        ctx.lineDashOffset = -(time * 42) % 16;
        ctx.stroke(route);
        ctx.restore();

        points.forEach(([x, y], i) => {
          ctx.fillStyle = i === 4 ? '#ffbd55' : '#57f8a1';
          ctx.fillRect(x - 9, y - 4, 18, 8);
          ctx.fillStyle = '#093122';
          ctx.fillRect(x - 8, y - 3, 16, 6);
        });
      }, { statusBadge }));
    }

    // 0. SME Research Agent Cyclic Graph Feed (SEARCH <-> SYNTH -> REPORT <-> VALIDATE)
    const agentCanvas = grid.querySelector<HTMLCanvasElement>('[data-feed-canvas="research-agent"]');
    const agentBadge = grid.querySelector<HTMLElement>('[data-feed-raf="research-agent"]');
    if (agentCanvas) {
      const nodes = [
        { x: 38, y: 55, label: 'SRCH' },
        { x: 102, y: 30, label: 'SYNT' },
        { x: 164, y: 55, label: 'REPT' },
        { x: 224, y: 80, label: 'VALD' },
      ];
      const edges = [
        [0, 1],
        [1, 0],
        [1, 2],
        [2, 3],
        [3, 2],
      ];
      loops.push(
        new ManagedCanvasLoop(
          agentCanvas,
          (ctx, sec, _dt, c) => {
            ctx.fillStyle = '#030705';
            ctx.fillRect(0, 0, c.width, c.height);

            // Subtle telemetry grid
            ctx.strokeStyle = 'rgba(166, 255, 77, 0.06)';
            ctx.lineWidth = 1;
            for (let gx = 0; gx < c.width; gx += 26) {
              ctx.beginPath();
              ctx.moveTo(gx, 0);
              ctx.lineTo(gx, c.height);
              ctx.stroke();
            }

            const activeStep = Math.floor(sec * 1.4) % edges.length;
            const pulseT = (sec * 1.4) % 1;

            // Edges + packet pulses
            edges.forEach(([fromIdx, toIdx], eIdx) => {
              const a = nodes[fromIdx];
              const b = nodes[toIdx];
              const isLoopback = fromIdx > toIdx;
              ctx.strokeStyle = isLoopback ? 'rgba(255, 176, 32, 0.35)' : 'rgba(166, 255, 77, 0.3)';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              const midY = isLoopback ? Math.max(a.y, b.y) + 22 : (a.y + b.y) * 0.5;
              ctx.moveTo(a.x, a.y);
              ctx.quadraticCurveTo((a.x + b.x) * 0.5, midY, b.x, b.y);
              ctx.stroke();

              if (eIdx === activeStep) {
                const u = 1 - pulseT;
                const px = u * u * a.x + 2 * u * pulseT * ((a.x + b.x) * 0.5) + pulseT * pulseT * b.x;
                const py = u * u * a.y + 2 * u * pulseT * midY + pulseT * pulseT * b.y;
                ctx.fillStyle = isLoopback ? '#ffb020' : '#a6ff4d';
                ctx.beginPath();
                ctx.arc(px, py, 3.5, 0, Math.PI * 2);
                ctx.fill();
              }
            });

            // Nodes
            const activeNodeIdx = edges[activeStep][1];
            nodes.forEach((n, idx) => {
              const hot = idx === activeNodeIdx;
              ctx.fillStyle = hot ? 'rgba(166, 255, 77, 0.25)' : '#07120c';
              ctx.strokeStyle = hot ? '#a6ff4d' : 'rgba(166, 255, 77, 0.5)';
              ctx.lineWidth = hot ? 1.8 : 1;
              ctx.fillRect(n.x - 19, n.y - 11, 38, 22);
              ctx.strokeRect(n.x - 19, n.y - 11, 38, 22);

              ctx.fillStyle = hot ? '#f2f7f4' : '#8ea696';
              ctx.font = 'bold 8px monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(n.label, n.x, n.y);
            });
          },
          { statusBadge: agentBadge },
        ),
      );
    }

    // 1. Collision Lab Feed
    const colCanvas = grid.querySelector<HTMLCanvasElement>('[data-feed-canvas="collision-lab"]');
    const colBadge = grid.querySelector<HTMLElement>('[data-feed-raf="collision-lab"]');
    if (colCanvas) {
      const obstacles = [
        { x: 54, y: 30, r: 12 },
        { x: 118, y: 62, r: 15 },
        { x: 174, y: 28, r: 11 },
      ];
      loops.push(
        new ManagedCanvasLoop(
          colCanvas,
          (ctx, sec, _dt, c) => {
            ctx.fillStyle = '#030705';
            ctx.fillRect(0, 0, c.width, c.height);

            ctx.strokeStyle = 'rgba(166, 255, 77, 0.08)';
            ctx.lineWidth = 1;
            for (let gx = 0; gx < c.width; gx += 22) {
              ctx.beginPath();
              ctx.moveTo(gx, 0);
              ctx.lineTo(gx, c.height);
              ctx.stroke();
            }

            for (const ob of obstacles) {
              ctx.strokeStyle = 'rgba(255, 176, 32, 0.7)';
              ctx.fillStyle = 'rgba(255, 176, 32, 0.13)';
              ctx.beginPath();
              ctx.arc(ob.x, ob.y, ob.r, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }

            const rx = c.width * 0.5 + Math.sin(sec * 1.1) * 74;
            const ry = c.height * 0.5 + Math.sin(sec * 2.2) * 26;
            const heading = Math.atan2(Math.cos(sec * 2.2) * 57, Math.cos(sec * 1.1) * 81);

            for (let a = -0.75; a <= 0.75; a += 0.25) {
              const ang = heading + a;
              let dist = 48;
              const ex = rx + Math.cos(ang) * dist;
              const ey = ry + Math.sin(ang) * dist;
              for (const ob of obstacles) {
                if (Math.hypot(ex - ob.x, ey - ob.y) < ob.r + 12) {
                  dist = 22;
                }
              }
              ctx.strokeStyle = dist < 30 ? 'rgba(255, 42, 75, 0.8)' : 'rgba(0, 255, 136, 0.38)';
              ctx.beginPath();
              ctx.moveTo(rx, ry);
              ctx.lineTo(rx + Math.cos(ang) * dist, ry + Math.sin(ang) * dist);
              ctx.stroke();
            }

            ctx.fillStyle = '#a6ff4d';
            ctx.beginPath();
            ctx.arc(rx, ry, 4.5, 0, Math.PI * 2);
            ctx.fill();
          },
          { statusBadge: colBadge },
        ),
      );
    }

    // 2. GAN MNIST Feed
    const ganCanvas = grid.querySelector<HTMLCanvasElement>('[data-feed-canvas="gan-mnist"]');
    const ganBadge = grid.querySelector<HTMLElement>('[data-feed-raf="gan-mnist"]');
    if (ganCanvas) {
      loops.push(
        new ManagedCanvasLoop(
          ganCanvas,
          (ctx, sec) => {
            const img = ctx.createImageData(28, 28);
            for (let y = 0; y < 28; y++) {
              for (let x = 0; x < 28; x++) {
                const dx = (x - 14) / 9.0;
                const dy = (y - 14) / 9.0;
                const ring = Math.sin(Math.hypot(dx + Math.sin(sec * 1.5) * 0.3, dy) * 4.3 - sec * 2.8);
                const wave = Math.cos(dx * 2.8 - dy * 2.2 + sec * 2.0);
                const v = Math.max(
                  0,
                  Math.min(1, (ring * 0.55 + wave * 0.45) * Math.exp(-(dx * dx + dy * dy) * 0.55) + 0.14),
                );
                const o = (y * 28 + x) * 4;
                img.data[o] = Math.round(v * 166);
                img.data[o + 1] = Math.round(v * 255);
                img.data[o + 2] = Math.round(v * 77);
                img.data[o + 3] = 255;
              }
            }
            ctx.putImageData(img, 0, 0);
          },
          { statusBadge: ganBadge },
        ),
      );
    }

    // 3. Binary Fuzzer Feed
    const fuzzCanvas = grid.querySelector<HTMLCanvasElement>('[data-feed-canvas="binary-fuzzer"]');
    const fuzzBadge = grid.querySelector<HTMLElement>('[data-feed-raf="binary-fuzzer"]');
    if (fuzzCanvas) {
      loops.push(
        new ManagedCanvasLoop(
          fuzzCanvas,
          (ctx, sec, _dt, c) => {
            ctx.fillStyle = '#030604';
            ctx.fillRect(0, 0, c.width, c.height);
            const tick = Math.floor(sec * 18);
            for (let r = 0; r < 5; r++) {
              for (let col = 0; col < 11; col++) {
                const seed = ((r * 31 + col * 17 + tick * 13) ^ (tick * 7)) & 255;
                ctx.fillStyle =
                  seed > 241
                    ? '#ff2a4b'
                    : seed > 202
                      ? '#ffb020'
                      : `rgba(166, 255, 77, ${(0.11 + (seed / 255) * 0.65).toFixed(2)})`;
                ctx.fillRect(col * 16 + 3, r * 16 + 3, 12, 12);
              }
            }
          },
          { statusBadge: fuzzBadge },
        ),
      );
    }

    // 4. Steganography Feed
    const stegCanvas = grid.querySelector<HTMLCanvasElement>('[data-feed-canvas="steganography"]');
    const stegBadge = grid.querySelector<HTMLElement>('[data-feed-raf="steganography"]');
    if (stegCanvas) {
      loops.push(
        new ManagedCanvasLoop(
          stegCanvas,
          (ctx, sec, _dt, c) => {
            const splitX = ((Math.sin(sec * 1.35) * 0.4 + 0.5) * c.width) | 0;
            const grad = ctx.createLinearGradient(0, 0, c.width, c.height);
            grad.addColorStop(0, '#0c1d14');
            grad.addColorStop(1, '#193828');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, c.width, c.height);

            ctx.fillStyle = '#030705';
            ctx.fillRect(splitX, 0, c.width - splitX, c.height);
            for (let y = 5; y < c.height - 5; y += 6) {
              for (let x = Math.max(5, splitX + 2); x < c.width - 5; x += 6) {
                const bit = ((x * 7 + y * 13) ^ 0x5a) & 3;
                if (bit > 1) {
                  ctx.fillStyle = bit === 3 ? '#00ff88' : 'rgba(166, 255, 77, 0.55)';
                  ctx.fillRect(x, y, 4, 4);
                }
              }
            }

            ctx.fillStyle = '#a6ff4d';
            ctx.fillRect(splitX - 1, 0, 2, c.height);
          },
          { statusBadge: stegBadge },
        ),
      );
    }

    document.addEventListener(
      'astro:before-swap',
      () => {
        for (const l of loops) l.destroy();
      },
      { once: true },
    );
  }
}
