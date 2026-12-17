import {
  BoundingBox,
  Point,
  ResizeHandle,
  Viewport,
  WhiteboardElement,
} from '../types/whiteboard';

export const ROTATION_HANDLE_OFFSET = 24;

export function generateId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'el_' + Math.random().toString(36).substring(2, 9) + Date.now().toString(36);
}

export function screenToCanvas(
  screenX: number,
  screenY: number,
  viewport: Viewport
): Point {
  return {
    x: (screenX - viewport.x) / viewport.zoom,
    y: (screenY - viewport.y) / viewport.zoom,
  };
}

export function canvasToScreen(
  canvasX: number,
  canvasY: number,
  viewport: Viewport
): Point {
  return {
    x: canvasX * viewport.zoom + viewport.x,
    y: canvasY * viewport.zoom + viewport.y,
  };
}

export function distance(p1: Point, p2: Point): number {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  return Math.sqrt(dx * dx + dy * dy);
}

export function distToSegment(p: Point, v: Point, w: Point): number {
  const l2 = (w.x - v.x) ** 2 + (w.y - v.y) ** 2;
  if (l2 === 0) return distance(p, v);
  let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
  t = Math.max(0, Math.min(1, t));
  return distance(p, {
    x: v.x + t * (w.x - v.x),
    y: v.y + t * (w.y - v.y),
  });
}

export function rotatePoint(point: Point, center: Point, angleDeg: number): Point {
  if (!angleDeg) return point;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

export function getElementBoundingBox(
  element: WhiteboardElement,
  accountForRotation: boolean = true
): BoundingBox {
  let rawBox: BoundingBox;
  switch (element.type) {
    case 'stroke': {
      if (!element.points || element.points.length === 0) {
        return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const pad = (element.size || 2) / 2;

      for (const p of element.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }

      minX -= pad;
      minY -= pad;
      maxX += pad;
      maxY += pad;

      rawBox = {
        minX,
        minY,
        maxX,
        maxY,
        width: Math.max(8, maxX - minX),
        height: Math.max(8, maxY - minY),
      };
      break;
    }
    case 'text': {
      rawBox = {
        minX: element.x,
        minY: element.y,
        maxX: element.x + element.width,
        maxY: element.y + element.height,
        width: element.width,
        height: element.height,
      };
      break;
    }
    case 'shape': {
      const minX = Math.min(element.x, element.x + element.width);
      const maxX = Math.max(element.x, element.x + element.width);
      const minY = Math.min(element.y, element.y + element.height);
      const maxY = Math.max(element.y, element.y + element.height);
      const pad = (element.strokeWidth || 2) / 2;
      rawBox = {
        minX: minX - pad,
        minY: minY - pad,
        maxX: maxX + pad,
        maxY: maxY + pad,
        width: Math.max(1, maxX - minX + pad * 2),
        height: Math.max(1, maxY - minY + pad * 2),
      };
      break;
    }
    case 'note':
    case 'image': {
      rawBox = {
        minX: element.x,
        minY: element.y,
        maxX: element.x + element.width,
        maxY: element.y + element.height,
        width: element.width,
        height: element.height,
      };
      break;
    }
  }

  if (accountForRotation && element.rotation) {
    const cx = rawBox.minX + rawBox.width / 2;
    const cy = rawBox.minY + rawBox.height / 2;
    const center: Point = { x: cx, y: cy };
    const p1 = rotatePoint({ x: rawBox.minX, y: rawBox.minY }, center, element.rotation);
    const p2 = rotatePoint({ x: rawBox.maxX, y: rawBox.minY }, center, element.rotation);
    const p3 = rotatePoint({ x: rawBox.maxX, y: rawBox.maxY }, center, element.rotation);
    const p4 = rotatePoint({ x: rawBox.minX, y: rawBox.maxY }, center, element.rotation);

    const minX = Math.min(p1.x, p2.x, p3.x, p4.x);
    const maxX = Math.max(p1.x, p2.x, p3.x, p4.x);
    const minY = Math.min(p1.y, p2.y, p3.y, p4.y);
    const maxY = Math.max(p1.y, p2.y, p3.y, p4.y);

    return {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  return rawBox;
}

export function getElementCenter(element: WhiteboardElement): Point {
  const box = getElementBoundingBox(element, false);
  return {
    x: box.minX + box.width / 2,
    y: box.minY + box.height / 2,
  };
}

export function getCombinedBoundingBox(
  elements: WhiteboardElement[],
  accountForRotation: boolean = true
): BoundingBox | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of elements) {
    const box = getElementBoundingBox(el, accountForRotation);
    if (box.minX < minX) minX = box.minX;
    if (box.minY < minY) minY = box.minY;
    if (box.maxX > maxX) maxX = box.maxX;
    if (box.maxY > maxY) maxY = box.maxY;
  }

  if (minX === Infinity) return null;

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function isPointInElement(
  point: Point,
  element: WhiteboardElement,
  tolerance: number = 8
): boolean {
  if (element.rotation) {
    const center = getElementCenter(element);
    const localPoint = rotatePoint(point, center, -element.rotation);
    return isPointInElementUnrotated(localPoint, element, tolerance);
  }
  return isPointInElementUnrotated(point, element, tolerance);
}

function isPointInElementUnrotated(
  point: Point,
  element: WhiteboardElement,
  tolerance: number = 8
): boolean {
  const box = getElementBoundingBox(element, false);
  // Quick rejection if outside expanded bbox
  if (
    point.x < box.minX - tolerance ||
    point.x > box.maxX + tolerance ||
    point.y < box.minY - tolerance ||
    point.y > box.maxY + tolerance
  ) {
    return false;
  }

  switch (element.type) {
    case 'stroke': {
      const radius = Math.max(element.size / 2, 4) + tolerance;
      if (element.points.length === 1) {
        return distance(point, element.points[0]) <= radius;
      }
      for (let i = 0; i < element.points.length - 1; i++) {
        if (distToSegment(point, element.points[i], element.points[i + 1]) <= radius) {
          return true;
        }
      }
      return false;
    }
    case 'text':
    case 'note':
    case 'image': {
      return (
        point.x >= box.minX - tolerance &&
        point.x <= box.maxX + tolerance &&
        point.y >= box.minY - tolerance &&
        point.y <= box.maxY + tolerance
      );
    }
    case 'shape': {
      if (element.shapeType === 'line' || element.shapeType === 'arrow') {
        const start: Point = { x: element.x, y: element.y };
        const end: Point = { x: element.x + element.width, y: element.y + element.height };
        const radius = Math.max(element.strokeWidth / 2, 4) + tolerance;
        return distToSegment(point, start, end) <= radius;
      } else if (element.shapeType === 'circle') {
        const cx = element.x + element.width / 2;
        const cy = element.y + element.height / 2;
        const rx = Math.abs(element.width) / 2;
        const ry = Math.abs(element.height) / 2;
        if (rx === 0 || ry === 0) return false;
        // Normalized ellipse distance
        const norm = ((point.x - cx) ** 2) / ((rx + tolerance) ** 2) +
                     ((point.y - cy) ** 2) / ((ry + tolerance) ** 2);
        return norm <= 1.0;
      } else {
        // Rectangle
        return (
          point.x >= box.minX - tolerance &&
          point.x <= box.maxX + tolerance &&
          point.y >= box.minY - tolerance &&
          point.y <= box.maxY + tolerance
        );
      }
    }
  }
}

export function isElementInBox(element: WhiteboardElement, selectionBox: BoundingBox): boolean {
  const elBox = getElementBoundingBox(element);
  // Check overlap / intersection
  return !(
    elBox.maxX < selectionBox.minX ||
    elBox.minX > selectionBox.maxX ||
    elBox.maxY < selectionBox.minY ||
    elBox.minY > selectionBox.maxY
  );
}

export function moveElement(element: WhiteboardElement, dx: number, dy: number): WhiteboardElement {
  switch (element.type) {
    case 'stroke': {
      return {
        ...element,
        points: element.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
      };
    }
    case 'text':
    case 'note':
    case 'shape':
    case 'image': {
      return {
        ...element,
        x: element.x + dx,
        y: element.y + dy,
      };
    }
  }
}

export function normalizeAngle(angleDeg: number): number {
  let normalized = Math.round(angleDeg % 360);
  if (normalized < 0) normalized += 360;
  return normalized;
}

export function rotateElementAroundPoint(
  element: WhiteboardElement,
  pivot: Point,
  angleDeltaDeg: number,
  newGroupRotation?: number
): WhiteboardElement {
  const currentCenter = getElementCenter(element);
  const newCenter = rotatePoint(currentCenter, pivot, angleDeltaDeg);
  const dx = newCenter.x - currentCenter.x;
  const dy = newCenter.y - currentCenter.y;
  const moved = moveElement(element, dx, dy);
  const newRot = normalizeAngle((element.rotation || 0) + angleDeltaDeg);
  return {
    ...moved,
    rotation: newRot,
    ...(newGroupRotation !== undefined ? { groupRotation: newGroupRotation } : {}),
  };
}

export function getSelectionFrame(
  elements: WhiteboardElement[]
): { box: BoundingBox; rotation: number } | null {
  if (elements.length === 0) return null;
  if (elements.length === 1) {
    const el = elements[0];
    return {
      box: getElementBoundingBox(el, false),
      rotation: el.rotation || 0,
    };
  }

  const firstGroupRot = elements[0].groupRotation;
  const hasSharedGroupRot =
    firstGroupRot !== undefined &&
    elements.every((el) => Math.abs((el.groupRotation || 0) - firstGroupRot) < 0.01);
  const rotation = hasSharedGroupRot ? normalizeAngle(firstGroupRot || 0) : 0;

  if (rotation === 0) {
    const box = getCombinedBoundingBox(elements, true);
    return box ? { box, rotation: 0 } : null;
  }

  const origin: Point = { x: 0, y: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of elements) {
    const unrotatedEl = rotateElementAroundPoint(el, origin, -rotation);
    const box = getElementBoundingBox(unrotatedEl, true);
    if (box.minX < minX) minX = box.minX;
    if (box.minY < minY) minY = box.minY;
    if (box.maxX > maxX) maxX = box.maxX;
    if (box.maxY > maxY) maxY = box.maxY;
  }

  if (minX === Infinity) return null;

  const width = maxX - minX;
  const height = maxY - minY;
  const unrotCenter: Point = {
    x: minX + width / 2,
    y: minY + height / 2,
  };
  const worldCenter = rotatePoint(unrotCenter, origin, rotation);

  return {
    box: {
      minX: worldCenter.x - width / 2,
      minY: worldCenter.y - height / 2,
      maxX: worldCenter.x + width / 2,
      maxY: worldCenter.y + height / 2,
      width,
      height,
    },
    rotation,
  };
}

export function resizeElement(
  element: WhiteboardElement,
  origBox: BoundingBox,
  handle: ResizeHandle,
  mouseDelta: Point,
  frameRotation: number = 0,
  isGroupResize: boolean = false
): WhiteboardElement {
  const { minX, minY, maxX, maxY, width: origW, height: origH } = origBox;
  if (origW <= 0 || origH <= 0) return element;

  const origCenter: Point = {
    x: minX + origW / 2,
    y: minY + origH / 2,
  };

  const localDelta = frameRotation
    ? rotatePoint(mouseDelta, { x: 0, y: 0 }, -frameRotation)
    : mouseDelta;

  let newMinX = minX;
  let newMinY = minY;
  let newMaxX = maxX;
  let newMaxY = maxY;

  if (handle.includes('w')) newMinX += localDelta.x;
  if (handle.includes('e')) newMaxX += localDelta.x;
  if (handle.includes('n')) newMinY += localDelta.y;
  if (handle.includes('s')) newMaxY += localDelta.y;

  // Prevent flipping / inversion to < 10px
  if (newMaxX - newMinX < 10) {
    if (handle.includes('w')) newMinX = newMaxX - 10;
    else newMaxX = newMinX + 10;
  }
  if (newMaxY - newMinY < 10) {
    if (handle.includes('n')) newMinY = newMaxY - 10;
    else newMaxY = newMinY + 10;
  }

  const scaleX = (newMaxX - newMinX) / origW;
  const scaleY = (newMaxY - newMinY) / origH;

  const unrotatedEl = frameRotation
    ? rotateElementAroundPoint(element, origCenter, -frameRotation)
    : element;

  let scaledEl: WhiteboardElement;
  switch (unrotatedEl.type) {
    case 'stroke': {
      const newPoints = unrotatedEl.points.map((p) => ({
        x: newMinX + (p.x - minX) * scaleX,
        y: newMinY + (p.y - minY) * scaleY,
      }));
      scaledEl = {
        ...unrotatedEl,
        points: newPoints,
      };
      break;
    }
    case 'text': {
      const newFontSize = Math.max(12, Math.round(unrotatedEl.fontSize * Math.min(scaleX, scaleY)));
      scaledEl = {
        ...unrotatedEl,
        x: newMinX + (unrotatedEl.x - minX) * scaleX,
        y: newMinY + (unrotatedEl.y - minY) * scaleY,
        width: Math.max(10, unrotatedEl.width * scaleX),
        height: Math.max(10, unrotatedEl.height * scaleY),
        fontSize: newFontSize,
      };
      break;
    }
    case 'shape': {
      if (unrotatedEl.shapeType === 'line' || unrotatedEl.shapeType === 'arrow') {
        const length = Math.hypot(unrotatedEl.width, unrotatedEl.height);
        if (length === 0) {
          scaledEl = { ...unrotatedEl };
          break;
        }

        if (!isGroupResize) {
          const elMinX = Math.min(unrotatedEl.x, unrotatedEl.x + unrotatedEl.width);
          const elMaxX = Math.max(unrotatedEl.x, unrotatedEl.x + unrotatedEl.width);
          const elMinY = Math.min(unrotatedEl.y, unrotatedEl.y + unrotatedEl.height);
          const elMaxY = Math.max(unrotatedEl.y, unrotatedEl.y + unrotatedEl.height);
          const elW = elMaxX - elMinX;
          const elH = elMaxY - elMinY;

          const signX = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
          const signY = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;

          let rawScale = 1;
          if (signX !== 0 && signY !== 0) {
            const denom = elW * elW + elH * elH;
            rawScale = 1 + (signX * elW * localDelta.x + signY * elH * localDelta.y) / denom;
          } else if (signX !== 0) {
            rawScale = elW > 0 ? 1 + (signX * localDelta.x) / elW : 1;
          } else if (signY !== 0) {
            rawScale = elH > 0 ? 1 + (signY * localDelta.y) / elH : 1;
          }

          const minScale = Math.min(1, 10 / length);
          const scale = Math.max(minScale, rawScale);

          const anchorX =
            signX === 1 ? elMinX : signX === -1 ? elMaxX : (elMinX + elMaxX) / 2;
          const anchorY =
            signY === 1 ? elMinY : signY === -1 ? elMaxY : (elMinY + elMaxY) / 2;

          scaledEl = {
            ...unrotatedEl,
            x: anchorX + (unrotatedEl.x - anchorX) * scale,
            y: anchorY + (unrotatedEl.y - anchorY) * scale,
            width: unrotatedEl.width * scale,
            height: unrotatedEl.height * scale,
          };
          break;
        }

        const dir = unrotatedEl.rotation
          ? rotatePoint(
              { x: unrotatedEl.width, y: unrotatedEl.height },
              { x: 0, y: 0 },
              unrotatedEl.rotation
            )
          : { x: unrotatedEl.width, y: unrotatedEl.height };
        const dirLen = Math.hypot(dir.x, dir.y) || 1;
        const ux = dir.x / dirLen;
        const uy = dir.y / dirLen;
        const minScale = Math.min(1, 10 / length);
        const uniformScale = Math.max(minScale, Math.hypot(ux * scaleX, uy * scaleY));

        const oldCenterX = unrotatedEl.x + unrotatedEl.width / 2;
        const oldCenterY = unrotatedEl.y + unrotatedEl.height / 2;
        const newCenterX = newMinX + (oldCenterX - minX) * scaleX;
        const newCenterY = newMinY + (oldCenterY - minY) * scaleY;
        const newWidth = unrotatedEl.width * uniformScale;
        const newHeight = unrotatedEl.height * uniformScale;

        scaledEl = {
          ...unrotatedEl,
          x: newCenterX - newWidth / 2,
          y: newCenterY - newHeight / 2,
          width: newWidth,
          height: newHeight,
        };
        break;
      }

      scaledEl = {
        ...unrotatedEl,
        x: newMinX + (unrotatedEl.x - minX) * scaleX,
        y: newMinY + (unrotatedEl.y - minY) * scaleY,
        width: unrotatedEl.width * scaleX,
        height: unrotatedEl.height * scaleY,
      };
      break;
    }
    case 'note': {
      scaledEl = {
        ...unrotatedEl,
        x: newMinX + (unrotatedEl.x - minX) * scaleX,
        y: newMinY + (unrotatedEl.y - minY) * scaleY,
        width: Math.max(20, unrotatedEl.width * scaleX),
        height: Math.max(20, unrotatedEl.height * scaleY),
      };
      break;
    }
    case 'image': {
      if (!isGroupResize && unrotatedEl.width > 0 && unrotatedEl.height > 0) {
        const elMinX = unrotatedEl.x;
        const elMaxX = unrotatedEl.x + unrotatedEl.width;
        const elMinY = unrotatedEl.y;
        const elMaxY = unrotatedEl.y + unrotatedEl.height;
        const elW = unrotatedEl.width;
        const elH = unrotatedEl.height;

        const signX = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
        const signY = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;

        let rawScale = 1;
        if (signX !== 0 && signY !== 0) {
          const denom = elW * elW + elH * elH;
          rawScale = 1 + (signX * elW * localDelta.x + signY * elH * localDelta.y) / denom;
        } else if (signX !== 0) {
          rawScale = 1 + (signX * localDelta.x) / elW;
        } else if (signY !== 0) {
          rawScale = 1 + (signY * localDelta.y) / elH;
        }

        const minDim = Math.min(elW, elH);
        const minScale = Math.min(1, 24 / Math.max(1, minDim));
        const scale = Math.max(minScale, rawScale);

        const anchorX = signX === 1 ? elMinX : signX === -1 ? elMaxX : (elMinX + elMaxX) / 2;
        const anchorY = signY === 1 ? elMinY : signY === -1 ? elMaxY : (elMinY + elMaxY) / 2;

        scaledEl = {
          ...unrotatedEl,
          x: anchorX + (unrotatedEl.x - anchorX) * scale,
          y: anchorY + (unrotatedEl.y - anchorY) * scale,
          width: elW * scale,
          height: elH * scale,
        };
        break;
      }

      scaledEl = {
        ...unrotatedEl,
        x: newMinX + (unrotatedEl.x - minX) * scaleX,
        y: newMinY + (unrotatedEl.y - minY) * scaleY,
        width: Math.max(24, unrotatedEl.width * scaleX),
        height: Math.max(24, unrotatedEl.height * scaleY),
      };
      break;
    }
  }

  if (frameRotation) {
    return rotateElementAroundPoint(scaledEl, origCenter, frameRotation, element.groupRotation);
  }
  return scaledEl;
}

export function getHandlePositions(box: BoundingBox): Record<ResizeHandle, Point> {
  const midX = box.minX + box.width / 2;
  const midY = box.minY + box.height / 2;

  return {
    nw: { x: box.minX, y: box.minY },
    n: { x: midX, y: box.minY },
    ne: { x: box.maxX, y: box.minY },
    e: { x: box.maxX, y: midY },
    se: { x: box.maxX, y: box.maxY },
    s: { x: midX, y: box.maxY },
    sw: { x: box.minX, y: box.maxY },
    w: { x: box.minX, y: midY },
  };
}

export function getRotatedHandlePositions(
  box: BoundingBox,
  rotationDeg?: number
): Record<ResizeHandle, Point> {
  const handles = getHandlePositions(box);
  if (!rotationDeg) return handles;
  const center: Point = {
    x: box.minX + box.width / 2,
    y: box.minY + box.height / 2,
  };
  const rotated: Record<ResizeHandle, Point> = {} as Record<ResizeHandle, Point>;
  for (const key of Object.keys(handles) as ResizeHandle[]) {
    rotated[key] = rotatePoint(handles[key], center, rotationDeg);
  }
  return rotated;
}

export function getRotationHandlePosition(
  box: BoundingBox,
  zoom: number = 1,
  rotationDeg?: number
): Point {
  const midX = box.minX + box.width / 2;
  const midY = box.minY + box.height / 2;
  const offsetDistance = ROTATION_HANDLE_OFFSET / zoom;
  const handleUnrotated: Point = {
    x: midX,
    y: box.minY - offsetDistance,
  };
  if (rotationDeg) {
    return rotatePoint(handleUnrotated, { x: midX, y: midY }, rotationDeg);
  }
  return handleUnrotated;
}

export function isPointInRotationHandle(
  point: Point,
  box: BoundingBox,
  zoom: number = 1,
  rotationDeg?: number,
  hitRadius: number = 12
): boolean {
  const handlePos = getRotationHandlePosition(box, zoom, rotationDeg);
  return distance(point, handlePos) <= hitRadius / zoom;
}

export function getHandleAtPoint(
  point: Point,
  box: BoundingBox,
  handleRadius: number = 8,
  rotationDeg?: number
): ResizeHandle | null {
  const handles = getRotatedHandlePositions(box, rotationDeg);
  const handleKeys: ResizeHandle[] = ['nw', 'ne', 'se', 'sw', 'n', 's', 'e', 'w'];

  for (const h of handleKeys) {
    const hp = handles[h];
    if (distance(point, hp) <= handleRadius) {
      return h;
    }
  }
  return null;
}

export function rotateElement(element: WhiteboardElement, angleDeltaDeg: number): WhiteboardElement {
  return {
    ...element,
    rotation: normalizeAngle((element.rotation || 0) + angleDeltaDeg),
  };
}

export function setElementRotation(element: WhiteboardElement, angleDeg: number): WhiteboardElement {
  return {
    ...element,
    rotation: normalizeAngle(angleDeg),
    groupRotation: 0,
  };
}

export function isPointInPolygon(point: Point, polygon: Point[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isElementInLasso(
  element: WhiteboardElement,
  polygon: Point[],
  precomputedPolyBox?: BoundingBox
): boolean {
  if (polygon.length < 3) return false;

  let polyMinX: number;
  let polyMaxX: number;
  let polyMinY: number;
  let polyMaxY: number;

  if (precomputedPolyBox) {
    polyMinX = precomputedPolyBox.minX;
    polyMaxX = precomputedPolyBox.maxX;
    polyMinY = precomputedPolyBox.minY;
    polyMaxY = precomputedPolyBox.maxY;
  } else {
    polyMinX = Infinity;
    polyMaxX = -Infinity;
    polyMinY = Infinity;
    polyMaxY = -Infinity;
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i];
      if (p.x < polyMinX) polyMinX = p.x;
      if (p.x > polyMaxX) polyMaxX = p.x;
      if (p.y < polyMinY) polyMinY = p.y;
      if (p.y > polyMaxY) polyMaxY = p.y;
    }
  }

  const elBox = getElementBoundingBox(element);
  if (
    elBox.maxX < polyMinX ||
    elBox.minX > polyMaxX ||
    elBox.maxY < polyMinY ||
    elBox.minY > polyMaxY
  ) {
    return false;
  }

  // 2. Element specific inclusion test
  if (element.type === 'stroke') {
    if (element.points.length === 0) return false;
    const step = Math.max(1, Math.floor(element.points.length / 10));
    for (let i = 0; i < element.points.length; i += step) {
      if (isPointInPolygon(element.points[i], polygon)) return true;
    }
    const midIdx = Math.floor(element.points.length / 2);
    if (isPointInPolygon(element.points[midIdx], polygon)) return true;
    return false;
  }

  // Shapes, text, notes:
  const center = {
    x: elBox.minX + elBox.width / 2,
    y: elBox.minY + elBox.height / 2,
  };
  if (isPointInPolygon(center, polygon)) return true;

  // Check 4 corners
  const corners: Point[] = [
    { x: elBox.minX, y: elBox.minY },
    { x: elBox.maxX, y: elBox.minY },
    { x: elBox.maxX, y: elBox.maxY },
    { x: elBox.minX, y: elBox.maxY },
  ];
  for (const c of corners) {
    if (isPointInPolygon(c, polygon)) return true;
  }

  // Also check if any polygon vertex is inside element
  for (const p of polygon) {
    if (
      p.x >= elBox.minX &&
      p.x <= elBox.maxX &&
      p.y >= elBox.minY &&
      p.y <= elBox.maxY
    ) {
      return true;
    }
  }

  return false;
}
