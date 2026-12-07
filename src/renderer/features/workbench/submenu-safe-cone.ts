export type Point2D = { x: number; y: number };

export type RectLike = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

function cross(p1: Point2D, p2: Point2D, p3: Point2D): number {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

/**
 * Determines whether the pointer lies within the safe-triangle ("aiming cone")
 * drawn from the trigger `origin` to the near vertical edge of `submenuRect`.
 */
export function isPointInSubmenuCone(
  point: Point2D,
  origin: Point2D,
  submenuRect: RectLike,
  side: 'right' | 'left',
  padding = 8,
): boolean {
  if (
    point.x >= submenuRect.left &&
    point.x <= submenuRect.right &&
    point.y >= submenuRect.top &&
    point.y <= submenuRect.bottom
  ) {
    return true;
  }

  const apex: Point2D = {
    x: side === 'right' ? origin.x - 4 : origin.x + 4,
    y: origin.y,
  };
  const edgeX = side === 'right' ? submenuRect.left : submenuRect.right;
  if (side === 'right' && point.x < apex.x) return false;
  if (side === 'left' && point.x > apex.x) return false;

  const topVertex: Point2D = { x: edgeX, y: submenuRect.top - padding };
  const bottomVertex: Point2D = { x: edgeX, y: submenuRect.bottom + padding };

  const d1 = cross(point, apex, topVertex);
  const d2 = cross(point, topVertex, bottomVertex);
  const d3 = cross(point, bottomVertex, apex);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}
