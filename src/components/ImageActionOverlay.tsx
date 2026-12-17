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
import { ImageElement, SplitMode, Viewport } from '../types/whiteboard';
import { getElementBoundingBox } from '../utils/math';

interface ImageActionOverlayProps {
  targetImage: ImageElement | null;
  viewport: Viewport;
  canvasWidth: number;
  canvasHeight: number;
  mode: 'hover' | 'crop' | 'split';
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

  const box = getElementBoundingBox(targetImage, true);
  const screenCenterX = (box.minX + box.width / 2) * viewport.zoom + viewport.x;
  const screenTopY = box.minY * viewport.zoom + viewport.y;
  const screenBottomY = box.maxY * viewport.zoom + viewport.y;

  // Position above the image by default; flip below if too close to top header
  const preferBelow = screenTopY < 110;
  const topPx = preferBelow
    ? Math.min(canvasHeight - 96, Math.max(72, screenBottomY + 14))
    : Math.max(68, screenTopY - 48);

  const clampedX = Math.max(130, Math.min(canvasWidth - 130, screenCenterX));

  return (
    <div
      style={{
        left: `${clampedX}px`,
        top: `${topPx}px`,
        transform: 'translateX(-50%)',
      }}
      onMouseEnter={onToolbarPointerEnter}
      onMouseLeave={onToolbarPointerLeave}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute z-30 pointer-events-auto flex items-center gap-1 p-1 rounded-xl bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border border-slate-200/80 dark:border-zinc-700/80 shadow-xl text-xs text-slate-700 dark:text-zinc-100 select-none whitespace-nowrap animate-in fade-in zoom-in-95 duration-150"
    >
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
  );
};
