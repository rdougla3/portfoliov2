import type { SimulationConfig, StepRecord, Vec2, World } from './types.js';

export interface CollectionPreview {
  sequence: number;
  world: World;
  config: SimulationConfig;
  current: StepRecord;
  trails: { episodeId: number; points: Vec2[] }[];
  completed: number;
  collisions: number;
}

/** A bounded visual summary; it never modifies the collector's records or timing. */
export class CollectionPreviewBuffer {
  private trails: CollectionPreview['trails'] = [];
  private current?: StepRecord;
  private sequence = 0;
  completed = 0;
  collisions = 0;
  constructor(private world: World, private config: SimulationConfig) {}
  step(record: StepRecord): void {
    this.current = record;
    let trail = this.trails.at(-1);
    if (!trail || trail.episodeId !== record.episodeId) {
      trail = { episodeId: record.episodeId, points: [{ ...record.observation.state.position }] };
      this.trails.push(trail);
      if (this.trails.length > 3) this.trails.shift();
    }
    trail.points.push({ ...record.nextObservation.state.position });
    if (trail.points.length > 512) {
      const last = trail.points.at(-1)!;
      trail.points = trail.points.filter((_, i) => i % 2 === 0);
      if (trail.points.at(-1) !== last) trail.points.push(last);
    }
  }
  snapshot(): CollectionPreview | undefined {
    if (!this.current) return undefined;
    return { sequence: ++this.sequence, world: this.world, config: this.config, current: this.current,
      trails: this.trails, completed: this.completed, collisions: this.collisions };
  }
}
