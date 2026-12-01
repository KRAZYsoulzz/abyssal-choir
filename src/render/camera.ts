import { clamp } from '../sim/math';

export class ViewportCamera {
  public x: number;
  public y: number;
  public zoom = 1;

  public targetX: number;
  public targetY: number;
  public targetZoom = 1;

  public viewWidth = 1280;
  public viewHeight = 720;

  constructor(
    public readonly worldWidth: number,
    public readonly worldHeight: number
  ) {
    this.x = worldWidth * 0.5;
    this.y = worldHeight * 0.5;
    this.targetX = this.x;
    this.targetY = this.y;
  }

  public setViewport(width: number, height: number): void {
    this.viewWidth = Math.max(1, width);
    this.viewHeight = Math.max(1, height);
  }

  /** Base scale so the entire basin fits cleanly inside the viewport at zoom=1 */
  public getBaseScale(): number {
    const sx = this.viewWidth / this.worldWidth;
    const sy = this.viewHeight / this.worldHeight;
    return Math.max(sx, sy);
  }

  public getScale(): number {
    return this.getBaseScale() * this.zoom;
  }

  public focusOn(worldX: number, worldY: number, desiredZoom?: number): void {
    this.targetX = clamp(worldX, 0, this.worldWidth);
    this.targetY = clamp(worldY, 0, this.worldHeight);
    if (desiredZoom !== undefined) {
      this.targetZoom = clamp(desiredZoom, 0.85, 4.2);
    }
  }

  public panByScreenDelta(dx: number, dy: number): void {
    const scale = this.getScale();
    this.targetX = clamp(this.targetX - dx / scale, 0, this.worldWidth);
    this.targetY = clamp(this.targetY - dy / scale, 0, this.worldHeight);
    this.x = this.targetX;
    this.y = this.targetY;
  }

  public zoomAtScreenPoint(screenX: number, screenY: number, zoomFactor: number): void {
    const before = this.screenToWorld(screenX, screenY);
    this.targetZoom = clamp(this.targetZoom * zoomFactor, 0.85, 4.2);
    this.zoom = this.targetZoom;
    const after = this.screenToWorld(screenX, screenY);
    this.targetX = clamp(this.targetX + (before.x - after.x), 0, this.worldWidth);
    this.targetY = clamp(this.targetY + (before.y - after.y), 0, this.worldHeight);
    this.x = this.targetX;
    this.y = this.targetY;
  }

  public resetView(): void {
    this.targetX = this.worldWidth * 0.5;
    this.targetY = this.worldHeight * 0.5;
    this.targetZoom = 1.0;
  }

  public update(dt: number): void {
    const t = clamp(dt * 7.5, 0, 1);
    this.x += (this.targetX - this.x) * t;
    this.y += (this.targetY - this.y) * t;
    this.zoom += (this.targetZoom - this.zoom) * t;
  }

  public screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
    const scale = this.getScale();
    return {
      x: (screenX - this.viewWidth * 0.5) / scale + this.x,
      y: (screenY - this.viewHeight * 0.5) / scale + this.y,
    };
  }

  public worldToScreen(worldX: number, worldY: number): { x: number; y: number } {
    const scale = this.getScale();
    return {
      x: (worldX - this.x) * scale + this.viewWidth * 0.5,
      y: (worldY - this.y) * scale + this.viewHeight * 0.5,
    };
  }

  /**
   * Returns normalized [0..1] world rect visible on screen for exact GPU fluid alignment.
   */
  public getNormalizedBounds(): {
    minX: number;
    minY: number;
    sizeX: number;
    sizeY: number;
  } {
    const scale = this.getScale();
    const halfW = (this.viewWidth * 0.5) / scale;
    const halfH = (this.viewHeight * 0.5) / scale;
    return {
      minX: (this.x - halfW) / this.worldWidth,
      minY: (this.y - halfH) / this.worldHeight,
      sizeX: (halfW * 2) / this.worldWidth,
      sizeY: (halfH * 2) / this.worldHeight,
    };
  }
}
