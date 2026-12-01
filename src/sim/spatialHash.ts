export interface SpatialEntity {
  x: number;
  y: number;
}

/**
 * Uniform-grid spatial hash for O(1) cell neighborhood queries.
 * Reuses internal bucket arrays across frames to avoid GC pauses.
 */
export class SpatialHash<T extends SpatialEntity> {
  private readonly cols: number;
  private readonly rows: number;
  private readonly invCellSize: number;
  private readonly buckets: T[][];

  constructor(
    public readonly width: number,
    public readonly height: number,
    public readonly cellSize: number
  ) {
    this.invCellSize = 1 / cellSize;
    this.cols = Math.max(1, Math.ceil(width * this.invCellSize));
    this.rows = Math.max(1, Math.ceil(height * this.invCellSize));
    this.buckets = Array.from({ length: this.cols * this.rows }, () => []);
  }

  clear(): void {
    for (let i = 0; i < this.buckets.length; i++) {
      this.buckets[i]!.length = 0;
    }
  }

  insert(entity: T): void {
    const cx = this.clampCol(Math.floor(entity.x * this.invCellSize));
    const cy = this.clampRow(Math.floor(entity.y * this.invCellSize));
    this.buckets[cy * this.cols + cx]!.push(entity);
  }

  queryRadius(x: number, y: number, radius: number, out: T[] = []): T[] {
    out.length = 0;
    const r2 = radius * radius;
    const minX = this.clampCol(Math.floor((x - radius) * this.invCellSize));
    const maxX = this.clampCol(Math.floor((x + radius) * this.invCellSize));
    const minY = this.clampRow(Math.floor((y - radius) * this.invCellSize));
    const maxY = this.clampRow(Math.floor((y + radius) * this.invCellSize));

    for (let cy = minY; cy <= maxY; cy++) {
      const rowOffset = cy * this.cols;
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.buckets[rowOffset + cx]!;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i]!;
          const dx = item.x - x;
          const dy = item.y - y;
          if (dx * dx + dy * dy <= r2) {
            out.push(item);
          }
        }
      }
    }
    return out;
  }

  private clampCol(c: number): number {
    return c < 0 ? 0 : c >= this.cols ? this.cols - 1 : c;
  }

  private clampRow(r: number): number {
    return r < 0 ? 0 : r >= this.rows ? this.rows - 1 : r;
  }
}
