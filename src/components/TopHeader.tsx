import React, { useState, useRef, useEffect } from 'react';
import {
  Undo2,
  Redo2,
  Sun,
  Moon,
  Grid,
  Download,
  Trash2,
  FileDown,
  FileUp,
  Sparkles,
  Minus,
  Plus,
  MoreVertical,
  Keyboard,
} from 'lucide-react';
import { Viewport, WhiteboardElement } from '../types/whiteboard';
import { importAssetsFromDataUrls } from '../utils/imageManager';

interface TopHeaderProps {
  isDark: boolean;
  onToggleTheme: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  gridType: 'dots' | 'grid' | 'none';
  onCycleGrid: () => void;
  viewport: Viewport;
  onResetZoom: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onOpenShortcuts: () => void;
  onOpenWhatsNew?: () => void;
  onExportPNG: () => void;
  onExportJSON: () => void;
  onImportJSON: (elements: WhiteboardElement[]) => void;
  elementsCount: number;
  selectedCount: number;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  isDark,
  onToggleTheme,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClear,
  gridType,
  onCycleGrid,
  viewport,
  onResetZoom,
  onZoomIn,
  onZoomOut,
  onOpenShortcuts,
  onOpenWhatsNew,
  onExportPNG,
  onExportJSON,
  onImportJSON,
  elementsCount,
  selectedCount,
}) => {
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [activeTooltip, setActiveTooltip] = useState<string | null>(null);
  const tooltipTimerRef = useRef<NodeJS.Timeout | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleOutsideClick = (e: PointerEvent) => {
      if (
        showMoreMenu &&
        moreMenuRef.current &&
        !moreMenuRef.current.contains(e.target as Node)
      ) {
        setShowMoreMenu(false);
      }
    };
    document.addEventListener('pointerdown', handleOutsideClick);
    return () => document.removeEventListener('pointerdown', handleOutsideClick);
  }, [showMoreMenu]);

  const showTooltip = (name: string) => {
    if (tooltipTimerRef.current) clearTimeout(tooltipTimerRef.current);
    setActiveTooltip(name);
  };

  const hideTooltip = () => {
    if (tooltipTimerRef.current) clearTimeout(tooltipTimerRef.current);
    tooltipTimerRef.current = setTimeout(() => {
      setActiveTooltip(null);
    }, 200);
  };

  const triggerClickTooltip = (name: string) => {
    if (tooltipTimerRef.current) clearTimeout(tooltipTimerRef.current);
    setActiveTooltip(name);
    tooltipTimerRef.current = setTimeout(() => {
      setActiveTooltip(null);
    }, 1800);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      let rawElements: unknown[] | null = null;
      if (Array.isArray(parsed)) {
        rawElements = parsed;
      } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.elements)) {
        rawElements = parsed.elements;
        if (parsed.assets && typeof parsed.assets === 'object') {
          await importAssetsFromDataUrls(parsed.assets as Record<string, string>);
        }
      }
      if (!rawElements) {
        triggerClickTooltip('Invalid JSON format');
        return;
      }
      const validElements = rawElements.filter(
        (item): item is WhiteboardElement =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as WhiteboardElement).id === 'string' &&
          ['stroke', 'text', 'shape', 'note', 'image'].includes((item as WhiteboardElement).type)
      );
      onImportJSON(validElements);
      triggerClickTooltip(`Imported ${validElements.length} ${validElements.length === 1 ? 'item' : 'items'}`);
    } catch {
      triggerClickTooltip('Failed to import JSON file');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <header className="absolute top-2 sm:top-3 left-2 sm:left-3 right-2 sm:right-3 z-30 pointer-events-none flex items-center justify-between">
      {/* Hidden File Input for Import JSON */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Tooltip Badge on hover & click/touch */}
      {activeTooltip && (
        <div className="absolute top-12 sm:top-14 left-1/2 -translate-x-1/2 pointer-events-none z-50 whitespace-nowrap bg-slate-900/90 dark:bg-zinc-800/95 text-white text-[11px] sm:text-xs font-medium px-2.5 py-1 rounded-full shadow-lg backdrop-blur-md border border-white/10 animate-in fade-in zoom-in-95 duration-150">
          {activeTooltip}
        </div>
      )}

      {/* Left zone: Brand & History controls */}
      <div className="pointer-events-auto flex items-center gap-1 sm:gap-2 p-1 sm:p-1.5 rounded-xl backdrop-blur-md transition-colors shadow-sm border border-slate-200/70 bg-white/90 dark:border-zinc-800/80 dark:bg-zinc-900/90 text-slate-800 dark:text-zinc-100">
        <div className="flex items-center px-1 sm:px-1.5 py-0.5">
          <img
            src="/logo.png"
            alt="Logo"
            className="h-7 sm:h-9 w-auto min-w-7 max-w-20 sm:max-w-36 object-contain rounded select-none"
          />
        </div>

        <div className="h-4 w-px bg-slate-200 dark:bg-zinc-700/80 mx-0.5" />

        {/* Undo button */}
        <button
          onClick={() => {
            if (canUndo) {
              onUndo();
              triggerClickTooltip('Undo (Ctrl+Z)');
            }
          }}
          onMouseEnter={() => showTooltip('Undo (Ctrl+Z)')}
          onMouseLeave={hideTooltip}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          className={`p-1 sm:p-1.5 rounded-lg transition-colors flex items-center justify-center ${
            canUndo
              ? 'hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200'
              : 'text-slate-300 dark:text-zinc-600 cursor-not-allowed'
          }`}
        >
          <Undo2 className="w-4 h-4" />
        </button>

        {/* Redo button */}
        <button
          onClick={() => {
            if (canRedo) {
              onRedo();
              triggerClickTooltip('Redo (Ctrl+Y)');
            }
          }}
          onMouseEnter={() => showTooltip('Redo (Ctrl+Y)')}
          onMouseLeave={hideTooltip}
          disabled={!canRedo}
          title="Redo (Ctrl+Y)"
          className={`p-1 sm:p-1.5 rounded-lg transition-colors flex items-center justify-center ${
            canRedo
              ? 'hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200'
              : 'text-slate-300 dark:text-zinc-600 cursor-not-allowed'
          }`}
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <div className="h-4 w-px bg-slate-200 dark:bg-zinc-700/80 mx-0.5" />

        {/* Minimal unboxed status info */}
        <div className="px-2 text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums hidden md:flex items-center gap-1.5">
          <span>{elementsCount} {elementsCount === 1 ? 'item' : 'items'}</span>
          {selectedCount > 0 && (
            <>
              <span className="text-slate-300 dark:text-zinc-600">·</span>
              <span className="text-indigo-600 dark:text-indigo-400 font-medium">
                {selectedCount} selected
              </span>
            </>
          )}
        </div>
      </div>

      {/* Right zone: View, Theme, Clear, and More (3-dots) menu */}
      <div className="pointer-events-auto flex items-center gap-1 sm:gap-1.5 p-1 sm:p-1.5 rounded-xl backdrop-blur-md transition-colors shadow-sm border border-slate-200/70 bg-white/90 dark:border-zinc-800/80 dark:bg-zinc-900/90 text-slate-800 dark:text-zinc-100">
        {/* Zoom controls with discrete step buttons and reset */}
        <div className="flex items-center gap-0.5">
          {onZoomOut && (
            <button
              onClick={() => {
                onZoomOut();
                triggerClickTooltip('Zoom Out (Ctrl -)');
              }}
              onMouseEnter={() => showTooltip('Zoom Out (Ctrl -)')}
              onMouseLeave={hideTooltip}
              title="Zoom Out (Ctrl + -)"
              className="hidden sm:flex p-1 rounded-md text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={() => {
              onResetZoom();
              triggerClickTooltip('Reset Zoom to 100% (Ctrl 0)');
            }}
            onMouseEnter={() => showTooltip('Reset Zoom to 100% (Ctrl 0)')}
            onMouseLeave={hideTooltip}
            title="Reset Zoom to 100% (Ctrl + 0)"
            className="px-1.5 py-0.5 text-xs font-mono font-medium rounded-md hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 transition-colors"
          >
            {Math.round(viewport.zoom * 100)}%
          </button>
          {onZoomIn && (
            <button
              onClick={() => {
                onZoomIn();
                triggerClickTooltip('Zoom In (Ctrl +)');
              }}
              onMouseEnter={() => showTooltip('Zoom In (Ctrl +)')}
              onMouseLeave={hideTooltip}
              title="Zoom In (Ctrl + +)"
              className="hidden sm:flex p-1 rounded-md text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Grid toggle */}
        <button
          onClick={() => {
            onCycleGrid();
            triggerClickTooltip(`Grid: ${gridType === 'dots' ? 'Lines' : gridType === 'grid' ? 'None' : 'Dots'} (G)`);
          }}
          onMouseEnter={() => showTooltip(`Grid: ${gridType} (G)`)}
          onMouseLeave={hideTooltip}
          title={`Grid style: ${gridType}`}
          className={`p-1 sm:p-1.5 rounded-lg transition-colors hover:bg-slate-100 dark:hover:bg-zinc-800 ${
            gridType !== 'none' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-zinc-400'
          }`}
        >
          <Grid className="w-4 h-4" />
        </button>

        {/* Theme toggle */}
        <button
          onClick={() => {
            onToggleTheme();
            triggerClickTooltip(isDark ? 'Switched to Light Mode' : 'Switched to Dark Mode');
          }}
          onMouseEnter={() => showTooltip(isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode')}
          onMouseLeave={hideTooltip}
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          className="p-1 sm:p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 transition-colors"
        >
          {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
        </button>

        {/* Clear Canvas */}
        <div className="relative">
          {showClearConfirm ? (
            <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/60 p-0.5 rounded-lg border border-red-200 dark:border-red-900/50">
              <span className="text-[11px] text-red-600 dark:text-red-400 font-medium px-1.5">Clear all?</span>
              <button
                onClick={() => {
                  onClear();
                  setShowClearConfirm(false);
                  triggerClickTooltip('Canvas Cleared');
                }}
                className="px-2 py-0.5 text-[11px] bg-red-600 hover:bg-red-700 text-white rounded font-medium transition-colors"
              >
                Yes
              </button>
              <button
                onClick={() => setShowClearConfirm(false)}
                className="px-1.5 py-0.5 text-[11px] text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200 transition-colors"
              >
                No
              </button>
            </div>
          ) : (
            <button
              onClick={() => {
                setShowClearConfirm(true);
                triggerClickTooltip('Clear Canvas');
              }}
              onMouseEnter={() => showTooltip('Clear Canvas')}
              onMouseLeave={hideTooltip}
              title="Clear Canvas"
              className="p-1 sm:p-1.5 rounded-lg hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 text-slate-500 dark:text-zinc-400 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* 3-Dots Dropdown Menu (Import, Export, What's New, Keyboard Shortcuts) */}
        <div ref={moreMenuRef} className="relative">
          <button
            onClick={() => {
              setShowMoreMenu((prev) => !prev);
            }}
            onMouseEnter={() => showTooltip('More Options')}
            onMouseLeave={hideTooltip}
            title="More Options"
            className={`p-1 sm:p-1.5 rounded-lg transition-colors flex items-center justify-center ${
              showMoreMenu
                ? 'bg-slate-100 dark:bg-zinc-800 text-indigo-600 dark:text-indigo-400'
                : 'hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300'
            }`}
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          {showMoreMenu && (
            <div className="absolute right-0 mt-2 w-52 rounded-xl shadow-xl border border-slate-200/80 bg-white/95 dark:border-zinc-800/90 dark:bg-zinc-900/95 backdrop-blur-md py-1.5 text-xs text-slate-700 dark:text-zinc-200 z-50 animate-in fade-in slide-in-from-top-1">
              <button
                onClick={() => {
                  setShowMoreMenu(false);
                  fileInputRef.current?.click();
                }}
                className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center gap-2.5 transition-colors"
              >
                <FileUp className="w-4 h-4 text-sky-500 shrink-0" />
                <span className="font-medium">Import JSON</span>
              </button>

              <button
                onClick={() => {
                  onExportJSON();
                  setShowMoreMenu(false);
                  triggerClickTooltip('Exported JSON');
                }}
                className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center gap-2.5 transition-colors"
              >
                <FileDown className="w-4 h-4 text-emerald-500 shrink-0" />
                <span className="font-medium">Export JSON</span>
              </button>

              <button
                onClick={() => {
                  onExportPNG();
                  setShowMoreMenu(false);
                  triggerClickTooltip('Exported PNG');
                }}
                className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center gap-2.5 transition-colors"
              >
                <Download className="w-4 h-4 text-indigo-500 shrink-0" />
                <span className="font-medium">Export PNG</span>
              </button>

              <div className="my-1 h-px bg-slate-200/70 dark:bg-zinc-800" />

              {onOpenWhatsNew && (
                <button
                  onClick={() => {
                    onOpenWhatsNew();
                    setShowMoreMenu(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center gap-2.5 transition-colors"
                >
                  <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                  <span className="font-medium">What's New</span>
                </button>
              )}

              <button
                onClick={() => {
                  onOpenShortcuts();
                  setShowMoreMenu(false);
                }}
                className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center gap-2.5 transition-colors"
              >
                <Keyboard className="w-4 h-4 text-slate-500 dark:text-zinc-400 shrink-0" />
                <span className="font-medium">Keyboard Shortcuts</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};

