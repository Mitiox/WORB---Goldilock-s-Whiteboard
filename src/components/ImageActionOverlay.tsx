import React from 'react';
import {
  Crop,
  Scissors,
  Check,
  X,
  RotateCcw,
  Columns2,
  Rows2,
  Grid2x2,
} from 'lucide-react';
import { CropBox, ImageElement, Point, SplitMode, Viewport } from '../types/whiteboard';
import { getElementBoundingBox, rotatePoint } from '../utils/math';

interface ImageActionOverlayProps {
  targetImage: ImageElement | null;
  viewport: Viewport;
  canvasWidth: number;
  canvasHeight: number;
  mode: 'hover' | 'crop' | 'split';
  isSelected?: boolean;
  cropBox?: CropBox | null;
  cropPivotCenter?: Point | null;
  cropRotation?: number;
  isAlreadyCropped: boolean;
  splitMode: SplitMode;
  onStartCrop: (imageId: string) => void;
  onStartSplit: (imageId: string) => void;
  onApplyCrop: () => void;
  onResetCrop: () => void;
  onCancelMode: () => void;
  onChangeSplitMode: (mode: SplitMode) => void;
  onApplySplit: () => void;
  onToolbarPointerEnter: () => void;
  onToolbarPointerLeave: () => void;
}

export const ImageActionOverlay: React.FC<ImageActionOverlayProps> = ({
  targetImage,
  viewport,
  canvasWidth,
  canvasHeight,
  mode,
  isSelected = false,
  cropBox = null,
  cropPivotCenter = null,
  cropRotation = 0,
  isAlreadyCropped,
  splitMode,
  onStartCrop,
  onStartSplit,
  onApplyCrop,
  onResetCrop,
  onCancelMode,
  onChangeSplitMode,
  onApplySplit,
  onToolbarPointerEnter,
  onToolbarPointerLeave,
}) => {
  if (!targetImage) return null;

  let box = getElementBoundingBox(targetImage, true);
  if (mode === 'crop' && cropBox) {
    if (cropRotation && cropPivotCenter) {
      const corners = [
        { x: cropBox.x, y: cropBox.y },
        { x: cropBox.x + cropBox.width, y: cropBox.y },
        { x: cropBox.x + cropBox.width, y: cropBox.y + cropBox.height },
        { x: cropBox.x, y: cropBox.y + cropBox.height },
      ].map((pt) => rotatePoint(pt, cropPivotCenter, cropRotation));
      const xs = corners.map((p) => p.x);
      const ys = corners.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      box = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
    } else {
      box = {
        minX: cropBox.x,
        minY: cropBox.y,
        maxX: cropBox.x + cropBox.width,
        maxY: cropBox.y + cropBox.height,
        width: cropBox.width,
        height: cropBox.height,
      };
    }
  }

  const screenLeftX = box.minX * viewport.zoom + viewport.x;
  const screenRightX = box.maxX * viewport.zoom + viewport.x;
  const screenTopY = box.minY * viewport.zoom + viewport.y;
  const screenBottomY = box.maxY * viewport.zoom + viewport.y;

  const barHeight = 36;
  const halfBarWidth = mode === 'split' ? 190 : mode === 'crop' ? 118 : 74;

  // Center over the visible horizontal span of the image border
  const visibleLeft = Math.max(12, screenLeftX);
  const visibleRight = Math.min(canvasWidth - 12, screenRightX);
  const anchorX =
    visibleRight > visibleLeft
      ? (visibleLeft + visibleRight) / 2
      : (screenLeftX + screenRightX) / 2;
  const clampedX = Math.max(
    halfBarWidth + 12,
    Math.min(canvasWidth - halfBarWidth - 12, anchorX)
  );

  // Leave clearance for the rotation handle only when the single-selected selection frame is shown
  const topGap = mode === 'hover' && isSelected ? Math.round(6 * viewport.zoom) + 34 : 6;
  const aboveBarTop = screenTopY - topGap - barHeight;
  const bottomLimit = canvasHeight - 92;

  let placement: 'above' | 'below' | 'inside' = 'above';
  let wrapperTop = aboveBarTop;

  if (aboveBarTop < 64) {
    if (screenBottomY + 8 + barHeight <= bottomLimit) {
      placement = 'below';
      // Start wrapper slightly above bottom border so pt-[10px] acts as a seamless hover bridge
      wrapperTop = Math.max(64, screenBottomY - 2);
    } else {
      placement = 'inside';
      wrapperTop = Math.max(68, Math.min(bottomLimit - barHeight, screenTopY + 10));
    }
  } else if (aboveBarTop > bottomLimit - barHeight) {
    placement = 'inside';
    wrapperTop = Math.max(68, bottomLimit - barHeight);
  }

  return (
    <div
      style={{
        left: `${clampedX}px`,
        top: `${wrapperTop}px`,
        transform: 'translateX(-50%)',
      }}
      onMouseEnter={onToolbarPointerEnter}
      onMouseLeave={onToolbarPointerLeave}
      onPointerDown={(e) => e.stopPropagation()}
      className={`absolute z-30 pointer-events-auto select-none ${
        placement === 'above' ? 'pb-2.5' : placement === 'below' ? 'pt-2.5' : ''
      }`}
    >
      <div className="flex items-center gap-1 p-1 rounded-xl bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border border-slate-200/80 dark:border-zinc-700/80 shadow-xl text-xs text-slate-700 dark:text-zinc-100 whitespace-nowrap">
        {mode === 'hover' && (
        <>
          <button
            onClick={() => onStartCrop(targetImage.id)}
            title="Crop image"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <Crop className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>Crop</span>
          </button>
          <div className="h-4 w-px bg-slate-200 dark:bg-zinc-700 shrink-0" />
          <button
            onClick={() => onStartSplit(targetImage.id)}
            title="Split image into tiles"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <Scissors className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            <span>Split</span>
          </button>
        </>
      )}

      {mode === 'crop' && (
        <>
          {isAlreadyCropped && (
            <>
              <button
                onClick={onResetCrop}
                title="Reset to full image"
                className="flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
              <div className="h-4 w-px bg-slate-200 dark:bg-zinc-700 shrink-0" />
            </>
          )}
          <button
            onClick={onCancelMode}
            title="Cancel crop (Esc)"
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Cancel</span>
          </button>
          <button
            onClick={onApplyCrop}
            title="Apply crop (Enter)"
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium transition-colors whitespace-nowrap shrink-0 shadow-xs"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Apply</span>
          </button>
        </>
      )}

      {mode === 'split' && (
        <>
          <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-zinc-800 p-0.5 rounded-lg">
            <button
              onClick={() => onChangeSplitMode('vertical')}
              title="Split vertically (Left / Right)"
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                splitMode === 'vertical'
                  ? 'bg-white dark:bg-zinc-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Vertical</span>
            </button>
            <button
              onClick={() => onChangeSplitMode('horizontal')}
              title="Split horizontally (Top / Bottom)"
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                splitMode === 'horizontal'
                  ? 'bg-white dark:bg-zinc-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200'
              }`}
            >
              <Rows2 className="w-3.5 h-3.5" />
              <span>Horizontal</span>
            </button>
            <button
              onClick={() => onChangeSplitMode('grid')}
              title="Split into 2×2 grid"
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                splitMode === 'grid'
                  ? 'bg-white dark:bg-zinc-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200'
              }`}
            >
              <Grid2x2 className="w-3.5 h-3.5" />
              <span>2×2 Grid</span>
            </button>
          </div>
          <div className="h-4 w-px bg-slate-200 dark:bg-zinc-700 shrink-0" />
          <button
            onClick={onCancelMode}
            title="Cancel split (Esc)"
            className="flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Cancel</span>
          </button>
          <button
            onClick={onApplySplit}
            title="Split image (Enter)"
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium transition-colors whitespace-nowrap shrink-0 shadow-xs"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Split</span>
          </button>
        </>
      )}
      </div>
    </div>
  );
};
