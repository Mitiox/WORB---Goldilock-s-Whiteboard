import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  BoundingBox,
  CropBox,
  ImageElement,
  LaserTrail,
  Point,
  ResizeHandle,
  ShapeType,
  SplitMode,
  StrokeElement,
  StrokeStyle,
  ToolType,
  Viewport,
  WhiteboardElement,
} from './types/whiteboard';
import {
  distance,
  generateId,
  getCombinedBoundingBox,
  getElementCenter,
  getHandleAtPoint,
  getSelectionFrame,
  isElementInBox,
  isElementInLasso,
  isPointInElement,
  isPointInRotationHandle,
  moveElement,
  normalizeAngle,
  resizeElement,
  rotateElementAroundPoint,
  rotatePoint,
  screenToCanvas,
  setElementRotation,
} from './utils/math';
import { LASER_FADE_MS, renderWhiteboard } from './utils/canvasRenderer';
import { useWhiteboardHistory } from './hooks/useWhiteboardHistory';
import { TopHeader } from './components/TopHeader';
import { Toolbar } from './components/Toolbar';
import { PropertiesBar } from './components/PropertiesBar';
import { KeyboardShortcutsModal } from './components/KeyboardShortcutsModal';
import { WhatsNewModal, CURRENT_APP_VERSION } from './components/WhatsNewModal';
import { AlignmentGuide, calculateAlignmentSnap } from './utils/alignment';
import { EditingState, InlineTextEditor } from './components/InlineTextEditor';
import { ImageActionOverlay } from './components/ImageActionOverlay';
import {
  exportAssetsAsDataUrls,
  processAndStoreImageFile,
  pruneUnusedAssets,
  subscribeAssetLoaded,
} from './utils/imageManager';

interface CropState {
  elementId: string;
  fullBox: CropBox;
  cropBox: CropBox;
  pivotCenter: Point;
  rotation: number;
}

interface SplitState {
  elementId: string;
  mode: SplitMode;
  ratio: number;
}

const CLIPBOARD_MARKER = '__worb_clipboard__';
const VALID_ELEMENT_TYPES = new Set(['stroke', 'text', 'shape', 'note', 'image']);

function cloneElementData(el: WhiteboardElement): WhiteboardElement {
  return moveElement(el, 0, 0);
}

function parseClipboardPayload(raw: string): WhiteboardElement[] | null {
  if (!raw || !raw.includes(CLIPBOARD_MARKER)) return null;
  try {
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      parsed[CLIPBOARD_MARKER] !== 1 ||
      !Array.isArray(parsed.elements) ||
      parsed.elements.length === 0
    ) {
      return null;
    }
    const valid = parsed.elements.filter((item: unknown): item is WhiteboardElement => {
      if (!item || typeof item !== 'object') return false;
      const candidate = item as Record<string, unknown>;
      if (typeof candidate.type !== 'string' || !VALID_ELEMENT_TYPES.has(candidate.type)) {
        return false;
      }
      if (candidate.type === 'stroke') {
        return Array.isArray(candidate.points) && candidate.points.length > 0;
      }
      return (
        typeof candidate.x === 'number' &&
        typeof candidate.y === 'number' &&
        Number.isFinite(candidate.x) &&
        Number.isFinite(candidate.y)
      );
    });
    return valid.length > 0 ? valid : null;
  } catch {
    return null;
  }
}

export default function App() {
  // Theme state
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('zendraw_theme');
      if (saved) return saved === 'dark';
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return true;
    }
  });

  // Separate color choices for different tools
  const [penColor, setPenColor] = useState<string>(isDark ? '#f8fafc' : '#0f172a');
  const [noteBgColor, setNoteBgColor] = useState<string>('#fef08a');
  const [textColor, setTextColor] = useState<string>(isDark ? '#ffffff' : '#000000');

  // Sync theme class to document & adjust defaults if matching previous default
  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('zendraw_theme', 'dark');
      setPenColor((prev) => (prev === '#0f172a' ? '#f8fafc' : prev));
      setTextColor((prev) => (prev === '#000000' ? '#ffffff' : prev));
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('zendraw_theme', 'light');
      setPenColor((prev) => (prev === '#f8fafc' ? '#0f172a' : prev));
      setTextColor((prev) => (prev === '#ffffff' ? '#000000' : prev));
    }
  }, [isDark]);

  // Viewport / canvas navigation
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [gridType, setGridType] = useState<'dots' | 'grid' | 'none'>('dots');

  // Tools & properties
  const [currentTool, setCurrentTool] = useState<ToolType>('select');
  const [penSize, setPenSize] = useState<number>(4);
  const [fontSize, setFontSize] = useState<number>(20);
  const [strokeStyle, setStrokeStyle] = useState<StrokeStyle>('solid');
  const [fillColor, setFillColor] = useState<string>('transparent');

  // History & Elements
  const {
    elements,
    setElements,
    pushState,
    undo,
    redo,
    canUndo,
    canRedo,
    clearBoard,
  } = useWhiteboardHistory([]);

  // Selection & interaction state
  const [activeShape, setActiveShape] = useState<ToolType>('rectangle');
  const [isShapeMenuOpen, setIsShapeMenuOpen] = useState<boolean>(false);
  const [highlightedShapeIndex, setHighlightedShapeIndex] = useState<number>(0);
  const [selectedIds, setSelectedIdsState] = useState<Set<string>>(new Set());
  const selectedIdsRef = useRef<Set<string>>(selectedIds);
  selectedIdsRef.current = selectedIds;

  const setSelectedIds = useCallback((next: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    setSelectedIdsState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      selectedIdsRef.current = resolved;
      return resolved;
    });
  }, []);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [currentDraft, setCurrentDraft] = useState<WhiteboardElement | null>(null);
  const [selectionBox, setSelectionBox] = useState<BoundingBox | null>(null);
  const [editingState, setEditingState] = useState<EditingState | null>(null);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState<boolean>(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState<boolean>(false);
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);
  const [lassoPoints, setLassoPoints] = useState<Point[] | null>(null);
  const [laserTrails, setLaserTrails] = useState<LaserTrail[]>([]);
  const [laserPointerPos, setLaserPointerPos] = useState<Point | null>(null);
  const activeLaserTrailIdRef = useRef<string | null>(null);
  const [cropState, setCropState] = useState<CropState | null>(null);
  const [splitState, setSplitState] = useState<SplitState | null>(null);
  const [assetRenderTick, setAssetRenderTick] = useState<number>(0);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<{ text: string; tone: 'error' | 'info' } | null>(null);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isHoveringImageToolbarRef = useRef<boolean>(false);
  const hoverClearTimerRef = useRef<NodeJS.Timeout | null>(null);
  const cropHandleRef = useRef<ResizeHandle | 'move' | null>(null);
  const initialCropBoxRef = useRef<CropBox | null>(null);
  const [isPropertiesOpen, setIsPropertiesOpen] = useState<boolean>(false);
  const clipboardElementsRef = useRef<WhiteboardElement[]>([]);
  const pasteCountRef = useRef<number>(0);
  const lastPasteAnchorRef = useRef<Point | null>(null);
  const lastPointerScreenPosRef = useRef<Point | null>(null);
  const pasteEventHandledAtRef = useRef<number>(0);
  const pasteFallbackTimerRef = useRef<NodeJS.Timeout | null>(null);

  const showToast = useCallback((text: string, tone: 'error' | 'info' = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage({ text, tone });
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 3400);
  }, []);

  // Redraw canvas whenever an IndexedDB-cached image finishes decoding
  useEffect(() => {
    return subscribeAssetLoaded(() => {
      setAssetRenderTick((t) => t + 1);
    });
  }, []);

  // Clean up unused image assets when the board & undo/redo history are empty
  useEffect(() => {
    if (elements.length === 0 && !canUndo && !canRedo) {
      pruneUnusedAssets(new Set());
    }
  }, [elements.length, canUndo, canRedo]);

  // Automatically show What's New modal once after every update
  useEffect(() => {
    try {
      const lastSeen = localStorage.getItem('worb_last_seen_version');
      if (lastSeen !== CURRENT_APP_VERSION) {
        setWhatsNewOpen(true);
      }
    } catch {
      // Fallback if localStorage is disabled in iframe
    }
  }, []);

  // Interaction tracking refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isPointerDownRef = useRef(false);
  const isSpacePressedRef = useRef(false);
  const key5HoldTimerRef = useRef<NodeJS.Timeout | null>(null);
  const key5IsPressedRef = useRef(false);
  const key5HeldLongEnoughRef = useRef(false);
  const interactionModeRef = useRef<
    'none' | 'drawing' | 'moving' | 'resizing' | 'marquee' | 'panning' | 'erasing' | 'lasso' | 'rotating' | 'laser' | 'cropping' | 'splitting' | 'two-finger-gesture'
  >('none');
  const dragStartCanvasPosRef = useRef<Point>({ x: 0, y: 0 });
  const dragStartScreenPosRef = useRef<Point>({ x: 0, y: 0 });
  const activeResizeHandleRef = useRef<ResizeHandle | null>(null);
  const initialResizeBoxRef = useRef<BoundingBox | null>(null);
  const initialResizeRotationRef = useRef<number>(0);
  const initialElementsSnapshotRef = useRef<WhiteboardElement[]>([]);
  const hasMovedRef = useRef<boolean>(false);
  const erasedAnyRef = useRef<boolean>(false);
  const rotationCenterRef = useRef<Point>({ x: 0, y: 0 });
  const initialRotationAngleRef = useRef<number>(0);
  const initialGroupRotationRef = useRef<number>(0);

  // Multi-touch tracking for phone & tablet gestures
  const activePointersRef = useRef<Map<number, Point>>(new Map());
  const initialPinchDistRef = useRef<number>(0);
  const initialPinchCenterRef = useRef<Point>({ x: 0, y: 0 });
  const initialPinchViewportRef = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });
  const touchGestureActiveRef = useRef<boolean>(false);

  // Dynamic canvas sizing with high-DPI support and mobile visualViewport sync
  const [canvasDimensions, setCanvasDimensions] = useState({ width: window.innerWidth, height: window.innerHeight });

  useEffect(() => {
    const updateDimensions = () => {
      const canvas = canvasRef.current;
      const rect = canvas?.parentElement?.getBoundingClientRect() || canvas?.getBoundingClientRect();
      const width = rect && rect.width > 0 ? rect.width : window.innerWidth;
      const height = rect && rect.height > 0 ? rect.height : window.innerHeight;
      setCanvasDimensions((prev) =>
        Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5
          ? prev
          : { width, height }
      );
    };

    updateDimensions();
    const observer = new ResizeObserver(updateDimensions);
    if (canvasRef.current?.parentElement) {
      observer.observe(canvasRef.current.parentElement);
    }
    window.addEventListener('resize', updateDimensions);
    window.visualViewport?.addEventListener('resize', updateDimensions);
    window.visualViewport?.addEventListener('scroll', updateDimensions);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateDimensions);
      window.visualViewport?.removeEventListener('resize', updateDimensions);
      window.visualViewport?.removeEventListener('scroll', updateDimensions);
    };
  }, []);

  // Track cursor screen position relative to canvas so paste lands at the cursor
  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        const scaleX = rect.width > 0 ? canvasDimensions.width / rect.width : 1;
        const scaleY = rect.height > 0 ? canvasDimensions.height / rect.height : 1;
        lastPointerScreenPosRef.current = {
          x: (e.clientX - rect.left) * scaleX,
          y: (e.clientY - rect.top) * scaleY,
        };
      }
    };
    window.addEventListener('pointermove', handleWindowPointerMove, { passive: true });
    return () => window.removeEventListener('pointermove', handleWindowPointerMove);
  }, [canvasDimensions.width, canvasDimensions.height]);

  // Convert client (viewport) coordinates to exact canvas logical coordinates (fixes phone Y-offset)
  const getScreenPointOnCanvas = useCallback(
    (clientX: number, clientY: number): Point => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: clientX, y: clientY };
      const rect = canvas.getBoundingClientRect();
      const scaleX = rect.width > 0 ? canvasDimensions.width / rect.width : 1;
      const scaleY = rect.height > 0 ? canvasDimensions.height / rect.height : 1;
      return {
        x: (clientX - rect.left) * scaleX,
        y: (clientY - rect.top) * scaleY,
      };
    },
    [canvasDimensions.width, canvasDimensions.height]
  );

  // Resize canvas buffer ONLY when dimensions change to avoid GPU buffer churn
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(canvasDimensions.width * dpr));
    canvas.height = Math.max(1, Math.round(canvasDimensions.height * dpr));
  }, [canvasDimensions]);

  // Redraw canvas with requestAnimationFrame batching for smooth 60fps rendering
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId: number;
    animId = requestAnimationFrame(() => {
      const scaleX = canvasDimensions.width > 0 ? canvas.width / canvasDimensions.width : 1;
      const scaleY = canvasDimensions.height > 0 ? canvas.height / canvasDimensions.height : 1;
      ctx.save();
      ctx.scale(scaleX, scaleY);

      renderWhiteboard(ctx, canvasDimensions.width, canvasDimensions.height, {
        elements,
        selectedIds,
        hoveredId,
        viewport,
        isDark,
        gridType,
        currentDraft,
        selectionBox,
        alignmentGuides,
        lassoPoints,
        editingId: editingState?.id,
        laserTrails,
        laserPointerPos: currentTool === 'laser' ? laserPointerPos : null,
        cropOverlay: cropState
          ? {
              elementId: cropState.elementId,
              fullBox: cropState.fullBox,
              cropBox: cropState.cropBox,
              pivotCenter: cropState.pivotCenter,
            }
          : null,
        splitOverlay: splitState
          ? {
              elementId: splitState.elementId,
              mode: splitState.mode,
              ratio: splitState.ratio,
            }
          : null,
      });

      ctx.restore();
    });

    return () => cancelAnimationFrame(animId);
  }, [
    elements,
    selectedIds,
    hoveredId,
    viewport,
    isDark,
    gridType,
    currentDraft,
    selectionBox,
    alignmentGuides,
    lassoPoints,
    editingState,
    canvasDimensions,
    laserTrails,
    laserPointerPos,
    currentTool,
    cropState,
    splitState,
    assetRenderTick,
  ]);

  // Continuous 60fps fade-out loop while laser trails are active on canvas
  useEffect(() => {
    if (laserTrails.length === 0) return;
    let rafId: number;
    const tick = () => {
      const now = performance.now();
      setLaserTrails((prev) => {
        const next = prev
          .map((trail) => ({
            ...trail,
            points: trail.points.filter((pt) => now - pt.timestamp < LASER_FADE_MS),
          }))
          .filter((trail) => trail.points.length >= 2 || activeLaserTrailIdRef.current === trail.id);
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [laserTrails.length > 0]);

  // Selected elements helper (memoized to prevent recalculations on every render)
  const selectedElements = useMemo(
    () => elements.filter((el) => selectedIds.has(el.id)),
    [elements, selectedIds]
  );

  const selectionFrame = useMemo(
    () => getSelectionFrame(selectedElements),
    [selectedElements]
  );

  const isSingleGroupSelected = useMemo(
    () =>
      selectedElements.length > 1 &&
      Boolean(selectedElements[0].groupId) &&
      selectedElements.every((e) => e.groupId === selectedElements[0].groupId),
    [selectedElements]
  );

  const isSelectedText = useMemo(
    () => selectedElements.length > 0 && selectedElements.every((e) => e.type === 'text'),
    [selectedElements]
  );
  const isSelectedNote = useMemo(
    () => selectedElements.length > 0 && selectedElements.every((e) => e.type === 'note'),
    [selectedElements]
  );

  // Dedicated active tool color - separates Sticky Notes, Text, and Pen
  const activeToolColor = useMemo(
    () =>
      currentTool === 'note' || isSelectedNote
        ? noteBgColor
        : currentTool === 'text' || isSelectedText
        ? textColor
        : penColor,
    [currentTool, isSelectedNote, isSelectedText, noteBgColor, textColor, penColor]
  );

  // Change properties of selected elements with clean tool separation (memoized handlers)
  const handlePropColorChange = useCallback(
    (newColor: string) => {
      if (currentTool === 'note' || isSelectedNote) {
        setNoteBgColor(newColor);
        if (selectedIds.size > 0) {
          const updated = elements.map((el) => {
            if (selectedIds.has(el.id) && el.type === 'note') {
              return { ...el, color: newColor };
            }
            return el;
          });
          pushState(updated);
        }
      } else if (currentTool === 'text' || isSelectedText) {
        setTextColor(newColor);
        if (selectedIds.size > 0) {
          const updated = elements.map((el) => {
            if (selectedIds.has(el.id) && el.type === 'text') {
              return { ...el, color: newColor };
            }
            return el;
          });
          pushState(updated);
        }
      } else {
        setPenColor(newColor);
        if (selectedIds.size > 0) {
          const updated = elements.map((el) => {
            if (!selectedIds.has(el.id)) return el;
            if (el.type === 'stroke') return { ...el, color: newColor };
            if (el.type === 'shape') return { ...el, strokeColor: newColor };
            if (el.type === 'text') return { ...el, color: newColor };
            return el;
          });
          pushState(updated);
        }
      }
    },
    [currentTool, isSelectedNote, isSelectedText, selectedIds, elements, pushState]
  );

  const handlePropPenSizeChange = useCallback(
    (newSize: number) => {
      setPenSize(newSize);
      if (selectedIds.size > 0) {
        const updated = elements.map((el) => {
          if (!selectedIds.has(el.id)) return el;
          if (el.type === 'stroke') return { ...el, size: newSize };
          if (el.type === 'shape') return { ...el, strokeWidth: newSize };
          return el;
        });
        pushState(updated);
      }
    },
    [selectedIds, elements, pushState]
  );

  const handlePropFontSizeChange = useCallback(
    (newFontSize: number) => {
      setFontSize(newFontSize);
      if (selectedIds.size > 0) {
        const updated = elements.map((el) => {
          if (!selectedIds.has(el.id)) return el;
          if (el.type === 'text') {
            const lines = el.text.split('\n');
            const maxLen = Math.max(...lines.map((l) => l.length));
            const estWidth = Math.max(60, maxLen * (newFontSize * 0.6));
            const estHeight = Math.max(30, lines.length * (newFontSize * 1.35));
            return { ...el, fontSize: newFontSize, width: estWidth, height: estHeight };
          }
          if (el.type === 'note') {
            return { ...el, fontSize: newFontSize };
          }
          return el;
        });
        pushState(updated);
      }
    },
    [selectedIds, elements, pushState]
  );

  const handlePropStrokeStyleChange = useCallback(
    (newStyle: StrokeStyle) => {
      setStrokeStyle(newStyle);
      if (selectedIds.size > 0) {
        const updated = elements.map((el) => {
          if (!selectedIds.has(el.id)) return el;
          if (el.type === 'stroke') return { ...el, strokeStyle: newStyle };
          if (el.type === 'shape') return { ...el, strokeStyle: newStyle };
          return el;
        });
        pushState(updated);
      }
    },
    [selectedIds, elements, pushState]
  );

  // Grouping helper: Expands any set of element IDs to include their grouped siblings
  const expandSelectionToGroups = useCallback(
    (ids: Set<string>, allElements: WhiteboardElement[]): Set<string> => {
      const result = new Set(ids);
      const groupIds = new Set<string>();

      for (const el of allElements) {
        if (ids.has(el.id) && el.groupId) {
          groupIds.add(el.groupId);
        }
      }

      if (groupIds.size > 0) {
        for (const el of allElements) {
          if (el.groupId && groupIds.has(el.groupId)) {
            result.add(el.id);
          }
        }
      }

      return result;
    },
    []
  );

  // Group elements: Ctrl+G
  const handleGroup = useCallback(() => {
    if (selectedIds.size < 2) return;
    const newGroupId = `group-${generateId()}`;
    const updated = elements.map((el) => {
      if (selectedIds.has(el.id)) {
        return { ...el, groupId: newGroupId, groupRotation: 0 };
      }
      return el;
    });
    pushState(updated);
  }, [selectedIds, elements, pushState]);

  // Ungroup elements: Ctrl+Shift+G
  const handleUngroup = useCallback(() => {
    if (selectedIds.size === 0) return;
    const updated = elements.map((el) => {
      if (selectedIds.has(el.id)) {
        const { groupId: _, groupRotation: __, ...rest } = el;
        return rest as WhiteboardElement;
      }
      return el;
    });
    pushState(updated);
  }, [selectedIds, elements, pushState]);

  // Actions on selected elements
  const deleteSelectedElements = useCallback(() => {
    if (selectedIds.size === 0) return;
    const remaining = elements.filter((el) => !selectedIds.has(el.id));
    setSelectedIds(new Set());
    pushState(remaining);
  }, [elements, selectedIds, pushState, setSelectedIds]);

  const duplicateSelectedElements = useCallback(() => {
    if (selectedIds.size === 0) return;
    const toDuplicate = elements.filter((el) => selectedIds.has(el.id));
    const newSelected = new Set<string>();

    // Map old groupIds to new groupIds to preserve group structure
    const groupMap = new Map<string, string>();
    toDuplicate.forEach((el) => {
      if (el.groupId && !groupMap.has(el.groupId)) {
        groupMap.set(el.groupId, `group-${generateId()}`);
      }
    });

    const duplicated: WhiteboardElement[] = toDuplicate.map((el) => {
      const newId = generateId();
      newSelected.add(newId);
      const moved = moveElement(el, 30, 30);
      const newGroupId = el.groupId ? groupMap.get(el.groupId) : undefined;
      return {
        ...moved,
        id: newId,
        zIndex: Date.now() + Math.random(),
        ...(newGroupId ? { groupId: newGroupId } : {}),
      };
    });

    const updated = [...elements, ...duplicated];
    setSelectedIds(newSelected);
    pushState(updated);
  }, [elements, selectedIds, pushState, setSelectedIds]);

  const copySelectedElements = useCallback(() => {
    if (selectedIds.size === 0) return;
    const toCopy = elements
      .filter((el) => selectedIds.has(el.id))
      .sort((a, b) => a.zIndex - b.zIndex)
      .map(cloneElementData);
    if (toCopy.length === 0) return;

    clipboardElementsRef.current = toCopy;
    pasteCountRef.current = 0;

    // Best-effort sync to system clipboard for cross-tab pasting
    try {
      const payload = JSON.stringify({
        [CLIPBOARD_MARKER]: 1,
        elements: toCopy,
      });
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        void navigator.clipboard.writeText(payload).catch(() => {});
      }
    } catch {
      // Clipboard API may be restricted inside sandboxed iframes
    }

    showToast(
      toCopy.length === 1 ? 'Copied 1 element' : `Copied ${toCopy.length} elements`,
      'info'
    );
  }, [elements, selectedIds, showToast]);

  const cutSelectedElements = useCallback(() => {
    if (selectedIds.size === 0) return;
    const toCut = elements
      .filter((el) => selectedIds.has(el.id))
      .sort((a, b) => a.zIndex - b.zIndex)
      .map(cloneElementData);
    if (toCut.length === 0) return;

    clipboardElementsRef.current = toCut;
    pasteCountRef.current = 0;

    try {
      const payload = JSON.stringify({
        [CLIPBOARD_MARKER]: 1,
        elements: toCut,
      });
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        void navigator.clipboard.writeText(payload).catch(() => {});
      }
    } catch {
      // Clipboard API may be restricted inside sandboxed iframes
    }

    setCropState(null);
    setSplitState(null);
    setHoveredId(null);
    const remaining = elements.filter((el) => !selectedIds.has(el.id));
    setSelectedIds(new Set());
    pushState(remaining);

    showToast(
      toCut.length === 1 ? 'Cut 1 element' : `Cut ${toCut.length} elements`,
      'info'
    );
  }, [elements, selectedIds, pushState, setSelectedIds, showToast]);

  const pasteElements = useCallback(
    (externalElements?: WhiteboardElement[]) => {
      const source =
        externalElements && externalElements.length > 0
          ? externalElements
          : clipboardElementsRef.current;
      if (source.length === 0) return false;

      const sortedSource = [...source].sort((a, b) => a.zIndex - b.zIndex);
      const sourceBox = getCombinedBoundingBox(sortedSource);

      const step = Math.max(12, Math.round(24 / Math.max(0.15, viewport.zoom)));
      const cursorScreen = lastPointerScreenPosRef.current;
      let dx = 0;
      let dy = 0;

      if (sourceBox && cursorScreen) {
        const cursorCanvas = screenToCanvas(cursorScreen.x, cursorScreen.y, viewport);
        const lastAnchor = lastPasteAnchorRef.current;
        const movedFromLastAnchor =
          !lastAnchor ||
          Math.hypot(cursorCanvas.x - lastAnchor.x, cursorCanvas.y - lastAnchor.y) >
            12 / Math.max(0.15, viewport.zoom);

        if (movedFromLastAnchor) {
          pasteCountRef.current = 1;
          lastPasteAnchorRef.current = cursorCanvas;
        } else {
          pasteCountRef.current += 1;
        }

        const cascade = (pasteCountRef.current - 1) * step;
        const srcCenterX = sourceBox.minX + sourceBox.width / 2;
        const srcCenterY = sourceBox.minY + sourceBox.height / 2;
        dx = cursorCanvas.x - srcCenterX + cascade;
        dy = cursorCanvas.y - srcCenterY + cascade;
      } else {
        pasteCountRef.current += 1;
        dx = step * pasteCountRef.current;
        dy = step * pasteCountRef.current;

        if (sourceBox) {
          const vpTopLeft = screenToCanvas(0, 0, viewport);
          const vpBottomRight = screenToCanvas(
            canvasDimensions.width,
            canvasDimensions.height,
            viewport
          );
          const isInView =
            sourceBox.maxX >= vpTopLeft.x &&
            sourceBox.minX <= vpBottomRight.x &&
            sourceBox.maxY >= vpTopLeft.y &&
            sourceBox.minY <= vpBottomRight.y;

          if (!isInView) {
            const vpCenterX = (vpTopLeft.x + vpBottomRight.x) / 2;
            const vpCenterY = (vpTopLeft.y + vpBottomRight.y) / 2;
            const srcCenterX = sourceBox.minX + sourceBox.width / 2;
            const srcCenterY = sourceBox.minY + sourceBox.height / 2;
            const cascadeOffset = (pasteCountRef.current - 1) * step;
            dx = vpCenterX - srcCenterX + cascadeOffset;
            dy = vpCenterY - srcCenterY + cascadeOffset;
          }
        }
      }

      const groupMap = new Map<string, string>();
      sortedSource.forEach((el) => {
        if (el.groupId && !groupMap.has(el.groupId)) {
          groupMap.set(el.groupId, `group-${generateId()}`);
        }
      });

      const baseZ = Math.max(Date.now(), ...elements.map((el) => el.zIndex)) + 1;
      const newSelected = new Set<string>();

      const pasted: WhiteboardElement[] = sortedSource.map((el, idx) => {
        const newId = generateId();
        newSelected.add(newId);
        const moved = moveElement(el, dx, dy);
        const newGroupId = el.groupId ? groupMap.get(el.groupId) : undefined;
        const { groupId: _oldGroupId, ...rest } = moved;
        return {
          ...rest,
          id: newId,
          zIndex: baseZ + idx,
          ...(newGroupId ? { groupId: newGroupId } : {}),
        } as WhiteboardElement;
      });

      setCropState(null);
      setSplitState(null);
      setEditingState(null);
      setCurrentTool('select');
      setSelectedIds(newSelected);
      pushState([...elements, ...pasted]);
      return true;
    },
    [canvasDimensions.width, canvasDimensions.height, elements, pushState, setSelectedIds, viewport]
  );

  const bringToFront = useCallback(() => {
    if (selectedIds.size === 0) return;
    const maxZ = Math.max(0, ...elements.map((e) => e.zIndex));
    const updated = elements.map((el) => {
      if (selectedIds.has(el.id)) {
        return { ...el, zIndex: maxZ + 1 };
      }
      return el;
    });
    pushState(updated);
  }, [selectedIds, elements, pushState]);

  const handleRotateCW = useCallback(() => {
    if (selectedElements.length === 0) return;
    const frame = getSelectionFrame(selectedElements);
    if (!frame) return;
    const center: Point = {
      x: frame.box.minX + frame.box.width / 2,
      y: frame.box.minY + frame.box.height / 2,
    };
    const newGroupRot = normalizeAngle(frame.rotation + 90);
    const updated = elements.map((el) => {
      if (selectedIds.has(el.id)) {
        return rotateElementAroundPoint(el, center, 90, newGroupRot);
      }
      return el;
    });
    pushState(updated);
  }, [elements, selectedElements, selectedIds, pushState]);

  const handleRotateCCW = useCallback(() => {
    if (selectedElements.length === 0) return;
    const frame = getSelectionFrame(selectedElements);
    if (!frame) return;
    const center: Point = {
      x: frame.box.minX + frame.box.width / 2,
      y: frame.box.minY + frame.box.height / 2,
    };
    const newGroupRot = normalizeAngle(frame.rotation - 90);
    const updated = elements.map((el) => {
      if (selectedIds.has(el.id)) {
        return rotateElementAroundPoint(el, center, -90, newGroupRot);
      }
      return el;
    });
    pushState(updated);
  }, [elements, selectedElements, selectedIds, pushState]);

  const handleResetRotation = useCallback(() => {
    if (selectedElements.length === 0) return;
    const frame = getSelectionFrame(selectedElements);
    if (!frame) return;
    if (selectedElements.length === 1) {
      const updated = elements.map((el) =>
        selectedIds.has(el.id) ? setElementRotation(el, 0) : el
      );
      pushState(updated);
      return;
    }
    const center: Point = {
      x: frame.box.minX + frame.box.width / 2,
      y: frame.box.minY + frame.box.height / 2,
    };
    const delta = -frame.rotation;
    const updated = elements.map((el) => {
      if (selectedIds.has(el.id)) {
        if (delta !== 0) {
          return rotateElementAroundPoint(el, center, delta, 0);
        }
        return setElementRotation(el, 0);
      }
      return el;
    });
    pushState(updated);
  }, [elements, selectedElements, selectedIds, pushState]);

  // Zoom by factor centered at specific screen coordinates
  const zoomAtPoint = useCallback(
    (factor: number, clientX: number, clientY: number) => {
      const screenPt = getScreenPointOnCanvas(clientX, clientY);
      setViewport((prev) => {
        const newZoom = Math.min(4.0, Math.max(0.15, prev.zoom * factor));
        if (Math.abs(newZoom - prev.zoom) < 0.0001) return prev;

        const mouseCanvas = screenToCanvas(screenPt.x, screenPt.y, prev);
        const newX = screenPt.x - mouseCanvas.x * newZoom;
        const newY = screenPt.y - mouseCanvas.y * newZoom;

        return { x: newX, y: newY, zoom: newZoom };
      });
    },
    [getScreenPointOnCanvas]
  );

  const handleZoomIn = useCallback(() => {
    zoomAtPoint(1.12, canvasDimensions.width / 2, canvasDimensions.height / 2);
  }, [zoomAtPoint, canvasDimensions.width, canvasDimensions.height]);

  const handleZoomOut = useCallback(() => {
    zoomAtPoint(1 / 1.12, canvasDimensions.width / 2, canvasDimensions.height / 2);
  }, [zoomAtPoint, canvasDimensions.width, canvasDimensions.height]);

  // Attach native non-passive wheel and pinch gesture listeners to prevent browser page/UI zoom
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleCanvasWheel = (e: WheelEvent) => {
      // Must prevent default on non-passive listener so browser does NOT zoom the webpage/UI!
      e.preventDefault();

      if (e.ctrlKey || e.metaKey || e.altKey) {
        // Trackpad pinch-to-zoom or Ctrl+Wheel
        let delta = e.deltaY;
        if (e.deltaMode === 1) delta *= 20; // Line mode
        else if (e.deltaMode === 2) delta *= 100; // Page mode

        // Calibrated smooth continuous zoom
        const sensitivity = 0.0015;
        const clampedDelta = Math.max(-80, Math.min(80, delta));
        const rawFactor = Math.exp(-clampedDelta * sensitivity);
        const zoomFactor = Math.min(1.06, Math.max(0.94, rawFactor));

        zoomAtPoint(zoomFactor, e.clientX, e.clientY);
      } else {
        // Two-finger pan
        setViewport((prev) => ({
          ...prev,
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        }));
      }
    };

    // Global listener to prevent the whole browser window from zooming if pinch happens outside the canvas
    const handleGlobalWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        // If event originated outside canvas (e.g. over UI panels), route zoom smoothly to canvas
        if (e.target !== canvas && !canvas.contains(e.target as Node)) {
          let delta = e.deltaY;
          if (e.deltaMode === 1) delta *= 20;
          else if (e.deltaMode === 2) delta *= 100;
          const sensitivity = 0.0015;
          const clampedDelta = Math.max(-80, Math.min(80, delta));
          const rawFactor = Math.exp(-clampedDelta * sensitivity);
          const zoomFactor = Math.min(1.06, Math.max(0.94, rawFactor));
          zoomAtPoint(zoomFactor, e.clientX, e.clientY);
        }
      }
    };

    // Safari gesture events for pinch zoom
    const handleGesture = (e: Event) => {
      e.preventDefault();
    };

    canvas.addEventListener('wheel', handleCanvasWheel, { passive: false });
    window.addEventListener('wheel', handleGlobalWheel, { passive: false });
    window.addEventListener('gesturestart', handleGesture, { passive: false });
    window.addEventListener('gesturechange', handleGesture, { passive: false });
    window.addEventListener('gestureend', handleGesture, { passive: false });

    return () => {
      canvas.removeEventListener('wheel', handleCanvasWheel);
      window.removeEventListener('wheel', handleGlobalWheel);
      window.removeEventListener('gesturestart', handleGesture);
      window.removeEventListener('gesturechange', handleGesture);
      window.removeEventListener('gestureend', handleGesture);
    };
  }, [zoomAtPoint]);

  // Helper to create and place a new sticky note
  const createStickyNote = (pos?: Point) => {
    const center = pos || screenToCanvas(
      canvasDimensions.width / 2,
      canvasDimensions.height / 2,
      viewport
    );
    const noteWidth = 200;
    const noteHeight = 180;
    const color = noteBgColor || '#fef08a';
    const initialText = '';

    const startX = pos ? Math.round(pos.x) : Math.round(center.x - noteWidth / 2);
    const startY = pos ? Math.round(pos.y) : Math.round(center.y - noteHeight / 2);

    const newNote: WhiteboardElement = {
      id: generateId(),
      type: 'note',
      x: startX,
      y: startY,
      width: noteWidth,
      height: noteHeight,
      text: initialText,
      color,
      textColor: '#1e293b',
      fontSize: 16,
      zIndex: Date.now(),
    };

    pushState([...elements, newNote]);
    setSelectedIds(new Set());

    setEditingState({
      id: newNote.id,
      type: 'note',
      canvasX: newNote.x,
      canvasY: newNote.y,
      initialText,
      fontSize: 16,
      color: '#1e293b',
      bgColor: color,
      width: noteWidth,
      height: noteHeight,
    });
  };

  // Helper to create and place a new text element
  const createTextBox = (pos?: Point) => {
    const center = pos || screenToCanvas(
      canvasDimensions.width / 2,
      canvasDimensions.height / 2,
      viewport
    );
    const currentFontSize = fontSize || 20;
    const initialText = '';
    const estWidth = 160;
    const estHeight = Math.max(36, Math.round(currentFontSize * 1.5));
    const color = textColor || (isDark ? '#ffffff' : '#000000');

    const startX = pos ? Math.round(pos.x) : Math.round(center.x - estWidth / 2);
    const startY = pos ? Math.round(pos.y) : Math.round(center.y - estHeight / 2);

    const newText: WhiteboardElement = {
      id: generateId(),
      type: 'text',
      x: startX,
      y: startY,
      width: estWidth,
      height: estHeight,
      text: initialText,
      fontSize: currentFontSize,
      color,
      zIndex: Date.now(),
    };

    pushState([...elements, newText]);
    setSelectedIds(new Set());

    setEditingState({
      id: newText.id,
      type: 'text',
      canvasX: newText.x,
      canvasY: newText.y,
      initialText,
      fontSize: currentFontSize,
      color,
      width: estWidth,
      height: estHeight,
    });
  };

  // Add one or more image files efficiently (enforces 5 MB limit, downscales, caches bitmap)
  const addImageFiles = useCallback(
    async (files: FileList | File[], dropCanvasPoint?: Point) => {
      const fileArray = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (fileArray.length === 0) {
        showToast('Please select a valid image file (PNG, JPG, WebP, GIF, or SVG).', 'error');
        return;
      }

      const center =
        dropCanvasPoint ||
        screenToCanvas(canvasDimensions.width / 2, canvasDimensions.height / 2, viewport);

      const newImages: ImageElement[] = [];
      const newSelected = new Set<string>();
      let errorMsg: string | null = null;

      for (let i = 0; i < fileArray.length; i++) {
        const file = fileArray[i];
        try {
          const { assetId, naturalWidth, naturalHeight } = await processAndStoreImageFile(file);

          const maxDisplayW = Math.max(220, (canvasDimensions.width * 0.52) / viewport.zoom);
          const maxDisplayH = Math.max(180, (canvasDimensions.height * 0.52) / viewport.zoom);
          const fitRatio = Math.min(
            1,
            maxDisplayW / naturalWidth,
            maxDisplayH / naturalHeight
          );
          const displayW = Math.max(48, Math.round(naturalWidth * fitRatio));
          const displayH = Math.max(48, Math.round(naturalHeight * fitRatio));
          const offset = i * 28;

          const newEl: ImageElement = {
            id: generateId(),
            type: 'image',
            assetId,
            x: Math.round(center.x - displayW / 2 + offset),
            y: Math.round(center.y - displayH / 2 + offset),
            width: displayW,
            height: displayH,
            naturalWidth,
            naturalHeight,
            cropX: 0,
            cropY: 0,
            cropWidth: naturalWidth,
            cropHeight: naturalHeight,
            zIndex: Date.now() + i,
          };
          newImages.push(newEl);
          newSelected.add(newEl.id);
        } catch (err) {
          errorMsg = err instanceof Error ? err.message : 'Failed to load image.';
        }
      }

      if (newImages.length > 0) {
        pushState([...elements, ...newImages]);
        setSelectedIds(newSelected);
        setCurrentTool('select');
        setCropState(null);
        setSplitState(null);
      }

      if (errorMsg) {
        showToast(errorMsg, 'error');
      }
    },
    [canvasDimensions.width, canvasDimensions.height, viewport, elements, pushState, setSelectedIds, showToast]
  );

  // Clipboard paste support for images & whiteboard elements (Ctrl+V / Cmd+V)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement ||
        (document.activeElement instanceof HTMLElement &&
          document.activeElement.isContentEditable)
      ) {
        return;
      }

      const items = e.clipboardData?.items;
      if (items) {
        const imageFiles: File[] = [];
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            const f = item.getAsFile();
            if (f) imageFiles.push(f);
          }
        }
        if (imageFiles.length > 0) {
          pasteEventHandledAtRef.current = Date.now();
          e.preventDefault();
          const targetPoint = lastPointerScreenPosRef.current
            ? screenToCanvas(
                lastPointerScreenPosRef.current.x,
                lastPointerScreenPosRef.current.y,
                viewport
              )
            : undefined;
          void addImageFiles(imageFiles, targetPoint);
          return;
        }
      }

      const plainText = e.clipboardData?.getData('text/plain') || '';
      const parsedElements = parseClipboardPayload(plainText);
      if (parsedElements) {
        pasteEventHandledAtRef.current = Date.now();
        e.preventDefault();
        pasteElements(parsedElements);
        return;
      }

      if (clipboardElementsRef.current.length > 0) {
        pasteEventHandledAtRef.current = Date.now();
        e.preventDefault();
        pasteElements();
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [addImageFiles, pasteElements, viewport]);

  useEffect(() => {
    return () => {
      if (pasteFallbackTimerRef.current) {
        clearTimeout(pasteFallbackTimerRef.current);
      }
    };
  }, []);

  // Enter interactive Crop Mode for an image
  const startCropMode = useCallback(
    (imageId: string) => {
      const target = elements.find((el): el is ImageElement => el.id === imageId && el.type === 'image');
      if (!target) return;
      const scaleX = target.width / Math.max(1, target.cropWidth);
      const scaleY = target.height / Math.max(1, target.cropHeight);
      const fullBox: CropBox = {
        x: target.x - target.cropX * scaleX,
        y: target.y - target.cropY * scaleY,
        width: target.naturalWidth * scaleX,
        height: target.naturalHeight * scaleY,
      };
      const cropBox: CropBox = {
        x: target.x,
        y: target.y,
        width: target.width,
        height: target.height,
      };
      if (hoverClearTimerRef.current) {
        clearTimeout(hoverClearTimerRef.current);
        hoverClearTimerRef.current = null;
      }
      isHoveringImageToolbarRef.current = false;
      setSplitState(null);
      setSelectedIds(new Set([target.id]));
      setCurrentTool('select');
      setCropState({
        elementId: target.id,
        fullBox,
        cropBox,
        pivotCenter: getElementCenter(target),
        rotation: target.rotation || 0,
      });
    },
    [elements, setSelectedIds]
  );

  const resetCropBox = useCallback(() => {
    setCropState((prev) => (prev ? { ...prev, cropBox: { ...prev.fullBox } } : null));
  }, []);

  const applyCrop = useCallback(() => {
    if (!cropState) return;
    const el = elements.find(
      (item): item is ImageElement => item.id === cropState.elementId && item.type === 'image'
    );
    if (!el) {
      setCropState(null);
      return;
    }

    const { fullBox, cropBox, pivotCenter, rotation } = cropState;
    const newCropX = Math.max(
      0,
      Math.min(el.naturalWidth - 4, Math.round(((cropBox.x - fullBox.x) / fullBox.width) * el.naturalWidth))
    );
    const newCropY = Math.max(
      0,
      Math.min(el.naturalHeight - 4, Math.round(((cropBox.y - fullBox.y) / fullBox.height) * el.naturalHeight))
    );
    const newCropW = Math.max(
      4,
      Math.min(el.naturalWidth - newCropX, Math.round((cropBox.width / fullBox.width) * el.naturalWidth))
    );
    const newCropH = Math.max(
      4,
      Math.min(el.naturalHeight - newCropY, Math.round((cropBox.height / fullBox.height) * el.naturalHeight))
    );

    const localNewCenter: Point = {
      x: cropBox.x + cropBox.width / 2,
      y: cropBox.y + cropBox.height / 2,
    };
    const worldNewCenter = rotation
      ? rotatePoint(localNewCenter, pivotCenter, rotation)
      : localNewCenter;

    const updated = elements.map((item) => {
      if (item.id !== el.id || item.type !== 'image') return item;
      return {
        ...item,
        x: worldNewCenter.x - cropBox.width / 2,
        y: worldNewCenter.y - cropBox.height / 2,
        width: cropBox.width,
        height: cropBox.height,
        cropX: newCropX,
        cropY: newCropY,
        cropWidth: newCropW,
        cropHeight: newCropH,
      };
    });

    if (hoverClearTimerRef.current) {
      clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
    isHoveringImageToolbarRef.current = false;
    setHoveredId(null);
    pushState(updated);
    setSelectedIds(new Set([el.id]));
    setCropState(null);
  }, [cropState, elements, pushState, setSelectedIds]);

  // Enter interactive Split Mode for an image
  const startSplitMode = useCallback(
    (imageId: string) => {
      const target = elements.find((el): el is ImageElement => el.id === imageId && el.type === 'image');
      if (!target) return;
      if (hoverClearTimerRef.current) {
        clearTimeout(hoverClearTimerRef.current);
        hoverClearTimerRef.current = null;
      }
      isHoveringImageToolbarRef.current = false;
      setCropState(null);
      setSelectedIds(new Set([target.id]));
      setCurrentTool('select');
      setSplitState({
        elementId: target.id,
        mode: 'vertical',
        ratio: 0.5,
      });
    },
    [elements, setSelectedIds]
  );

  const applySplit = useCallback(() => {
    if (!splitState) return;
    const el = elements.find(
      (item): item is ImageElement => item.id === splitState.elementId && item.type === 'image'
    );
    if (!el) {
      setSplitState(null);
      return;
    }

    const origCenter = getElementCenter(el);
    const rot = el.rotation || 0;
    const gap = Math.min(14, Math.max(6, Math.min(el.width, el.height) * 0.05));
    const ratio = Math.max(0.1, Math.min(0.9, splitState.ratio));
    const baseZ = el.zIndex;

    const makeSlice = (
      lx: number,
      ly: number,
      lw: number,
      lh: number,
      cX: number,
      cY: number,
      cW: number,
      cH: number,
      order: number
    ): ImageElement => {
      const localCenter = { x: lx + lw / 2, y: ly + lh / 2 };
      const worldCenter = rot ? rotatePoint(localCenter, origCenter, rot) : localCenter;
      const { groupId: _, groupRotation: __, ...baseProps } = el;
      return {
        ...baseProps,
        id: generateId(),
        x: worldCenter.x - lw / 2,
        y: worldCenter.y - lh / 2,
        width: lw,
        height: lh,
        cropX: cX,
        cropY: cY,
        cropWidth: Math.max(2, cW),
        cropHeight: Math.max(2, cH),
        zIndex: baseZ + order * 0.01,
      };
    };

    const slices: ImageElement[] = [];
    if (splitState.mode === 'vertical') {
      const leftW = el.width * ratio;
      const rightW = el.width * (1 - ratio);
      const leftCropW = Math.round(el.cropWidth * ratio);
      const rightCropW = el.cropWidth - leftCropW;

      slices.push(
        makeSlice(
          el.x - gap / 2,
          el.y,
          leftW,
          el.height,
          el.cropX,
          el.cropY,
          leftCropW,
          el.cropHeight,
          0
        ),
        makeSlice(
          el.x + leftW + gap / 2,
          el.y,
          rightW,
          el.height,
          el.cropX + leftCropW,
          el.cropY,
          rightCropW,
          el.cropHeight,
          1
        )
      );
    } else if (splitState.mode === 'horizontal') {
      const topH = el.height * ratio;
      const bottomH = el.height * (1 - ratio);
      const topCropH = Math.round(el.cropHeight * ratio);
      const bottomCropH = el.cropHeight - topCropH;

      slices.push(
        makeSlice(
          el.x,
          el.y - gap / 2,
          el.width,
          topH,
          el.cropX,
          el.cropY,
          el.cropWidth,
          topCropH,
          0
        ),
        makeSlice(
          el.x,
          el.y + topH + gap / 2,
          el.width,
          bottomH,
          el.cropX,
          el.cropY + topCropH,
          el.cropWidth,
          bottomCropH,
          1
        )
      );
    } else {
      const halfW = el.width * 0.5;
      const halfH = el.height * 0.5;
      const halfCropW = Math.round(el.cropWidth * 0.5);
      const halfCropH = Math.round(el.cropHeight * 0.5);
      const remCropW = el.cropWidth - halfCropW;
      const remCropH = el.cropHeight - halfCropH;

      slices.push(
        makeSlice(el.x - gap / 2, el.y - gap / 2, halfW, halfH, el.cropX, el.cropY, halfCropW, halfCropH, 0),
        makeSlice(el.x + halfW + gap / 2, el.y - gap / 2, halfW, halfH, el.cropX + halfCropW, el.cropY, remCropW, halfCropH, 1),
        makeSlice(el.x - gap / 2, el.y + halfH + gap / 2, halfW, halfH, el.cropX, el.cropY + halfCropH, halfCropW, remCropH, 2),
        makeSlice(el.x + halfW + gap / 2, el.y + halfH + gap / 2, halfW, halfH, el.cropX + halfCropW, el.cropY + halfCropH, remCropW, remCropH, 3)
      );
    }

    if (hoverClearTimerRef.current) {
      clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
    isHoveringImageToolbarRef.current = false;
    setHoveredId(null);
    const updated = elements.flatMap((item) => (item.id === el.id ? slices : [item]));
    pushState(updated);
    setSelectedIds(new Set(slices.map((s) => s.id)));
    setSplitState(null);
  }, [splitState, elements, pushState, setSelectedIds]);

  // Pointer Down
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (editingState) return; // Finish editing first

    if (hoverClearTimerRef.current) {
      clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
    isHoveringImageToolbarRef.current = false;

    const screenPt = getScreenPointOnCanvas(e.clientX, e.clientY);

    // Track active pointer positions in canvas-relative screen coordinates
    activePointersRef.current.set(e.pointerId, screenPt);

    // Multi-touch: 2 fingers -> enter 2-finger pinch-to-zoom & pan gesture mode
    if (activePointersRef.current.size >= 2) {
      touchGestureActiveRef.current = true;
      interactionModeRef.current = 'two-finger-gesture';

      // Discard any draft stroke started by the first finger to avoid stray dots
      setCurrentDraft(null);
      setSelectionBox(null);
      setAlignmentGuides([]);

      const pts = Array.from(activePointersRef.current.values());
      const p1 = pts[0];
      const p2 = pts[1];
      initialPinchDistRef.current = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      initialPinchCenterRef.current = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      initialPinchViewportRef.current = { ...viewport };
      return;
    }

    // If a multi-finger touch gesture is already active, ignore single-finger triggers until all lift
    if (touchGestureActiveRef.current) {
      return;
    }

    const canvasPoint = screenToCanvas(screenPt.x, screenPt.y, viewport);
    const isTouch = e.pointerType === 'touch';
    const rotTol = isTouch ? 26 : 14;
    const handleTol = (isTouch ? 24 : 10) / viewport.zoom;
    const elTol = (isTouch ? 18 : 8) / viewport.zoom;

    // 1. Text Tool click: place on canvas, start typing, deselect tool at the same time
    if (currentTool === 'text') {
      createTextBox(canvasPoint);
      setCurrentTool('select');
      return;
    }

    // 2. Note Tool click: place on canvas, start typing, deselect tool at the same time
    if (currentTool === 'note') {
      createStickyNote(canvasPoint);
      setCurrentTool('select');
      return;
    }

    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture fails
    }

    isPointerDownRef.current = true;
    dragStartCanvasPosRef.current = canvasPoint;
    dragStartScreenPosRef.current = screenPt;
    initialElementsSnapshotRef.current = elements;
    hasMovedRef.current = false;
    erasedAnyRef.current = false;

    // 0a. Active Crop Mode interaction
    if (cropState) {
      const localPt = cropState.rotation
        ? rotatePoint(canvasPoint, cropState.pivotCenter, -cropState.rotation)
        : canvasPoint;
      const cb = cropState.cropBox;
      const cbBox: BoundingBox = {
        minX: cb.x,
        minY: cb.y,
        maxX: cb.x + cb.width,
        maxY: cb.y + cb.height,
        width: cb.width,
        height: cb.height,
      };
      const cropHandle = getHandleAtPoint(localPt, cbBox, (isTouch ? 24 : 12) / viewport.zoom);
      if (cropHandle) {
        interactionModeRef.current = 'cropping';
        cropHandleRef.current = cropHandle;
        initialCropBoxRef.current = { ...cb };
        return;
      }
      if (
        localPt.x >= cb.x &&
        localPt.x <= cb.x + cb.width &&
        localPt.y >= cb.y &&
        localPt.y <= cb.y + cb.height
      ) {
        interactionModeRef.current = 'cropping';
        cropHandleRef.current = 'move';
        initialCropBoxRef.current = { ...cb };
        return;
      }
      return;
    }

    // 0b. Active Split Mode cut-line dragging
    if (splitState) {
      const splitEl = elements.find(
        (el): el is ImageElement => el.id === splitState.elementId && el.type === 'image'
      );
      if (splitEl && splitState.mode !== 'grid') {
        const localPt = splitEl.rotation
          ? rotatePoint(canvasPoint, getElementCenter(splitEl), -splitEl.rotation)
          : canvasPoint;
        const hitPad = (isTouch ? 24 : 14) / viewport.zoom;
        const insideImg =
          localPt.x >= splitEl.x - hitPad &&
          localPt.x <= splitEl.x + splitEl.width + hitPad &&
          localPt.y >= splitEl.y - hitPad &&
          localPt.y <= splitEl.y + splitEl.height + hitPad;
        if (insideImg) {
          interactionModeRef.current = 'splitting';
          const nextRatio =
            splitState.mode === 'vertical'
              ? (localPt.x - splitEl.x) / Math.max(1, splitEl.width)
              : (localPt.y - splitEl.y) / Math.max(1, splitEl.height);
          setSplitState((prev) =>
            prev ? { ...prev, ratio: Math.max(0.1, Math.min(0.9, nextRatio)) } : null
          );
          return;
        }
      }
      return;
    }

    // Check if middle click or spacebar held -> Pan mode
    if (e.button === 1 || isSpacePressedRef.current || currentTool === 'pan') {
      interactionModeRef.current = 'panning';
      return;
    }

    // 3. Eraser Tool
    if (currentTool === 'eraser') {
      interactionModeRef.current = 'erasing';
      eraseAtPoint(canvasPoint, isTouch);
      return;
    }

    // 3b. Laser Pointer Tool
    if (currentTool === 'laser') {
      interactionModeRef.current = 'laser';
      const trailId = generateId();
      activeLaserTrailIdRef.current = trailId;
      const now = performance.now();
      setLaserPointerPos(canvasPoint);
      setLaserTrails((prev) => [
        ...prev,
        { id: trailId, points: [{ x: canvasPoint.x, y: canvasPoint.y, timestamp: now }] },
      ]);
      return;
    }

    // 4. Drawing Pen / Highlighter
    if (currentTool === 'pen' || currentTool === 'highlighter') {
      interactionModeRef.current = 'drawing';
      const newStroke: StrokeElement = {
        id: generateId(),
        type: 'stroke',
        points: [canvasPoint],
        color: penColor,
        size: penSize,
        isHighlighter: currentTool === 'highlighter',
        strokeStyle: strokeStyle,
        zIndex: Date.now(),
      };
      setCurrentDraft(newStroke);
      return;
    }

    // 5. Shapes (Rectangle, Circle, Line, Arrow)
    if (['rectangle', 'circle', 'line', 'arrow'].includes(currentTool)) {
      interactionModeRef.current = 'drawing';
      const shapeType = currentTool as ShapeType;
      setCurrentDraft({
        id: generateId(),
        type: 'shape',
        shapeType,
        x: canvasPoint.x,
        y: canvasPoint.y,
        width: 0,
        height: 0,
        strokeColor: penColor,
        fillColor: fillColor,
        strokeWidth: penSize,
        strokeStyle: strokeStyle,
        zIndex: Date.now(),
      });
      return;
    }

    // 6. Select & Move Tool
    if (currentTool === 'select') {
      // A: Check if clicked a rotation handle or resize handle of current selection
      if (selectedElements.length > 0 && selectionFrame) {
        const { box: baseBox, rotation: rot } = selectionFrame;
        const pad = 6;
        const selBox: BoundingBox = {
          minX: baseBox.minX - pad,
          minY: baseBox.minY - pad,
          maxX: baseBox.maxX + pad,
          maxY: baseBox.maxY + pad,
          width: baseBox.width + pad * 2,
          height: baseBox.height + pad * 2,
        };

        // Check if clicked rotation knob (touch-tolerant)
        if (isPointInRotationHandle(canvasPoint, selBox, viewport.zoom, rot, rotTol)) {
          interactionModeRef.current = 'rotating';
          const midX = selBox.minX + selBox.width / 2;
          const midY = selBox.minY + selBox.height / 2;
          rotationCenterRef.current = { x: midX, y: midY };
          initialRotationAngleRef.current = Math.atan2(canvasPoint.y - midY, canvasPoint.x - midX);
          initialGroupRotationRef.current = rot;
          if (canvasRef.current) {
            canvasRef.current.style.cursor = 'grab';
          }
          return;
        }

        // Check if clicked resize handle (touch-tolerant)
        const handle = getHandleAtPoint(canvasPoint, selBox, handleTol, rot);
        if (handle) {
          interactionModeRef.current = 'resizing';
          activeResizeHandleRef.current = handle;
          initialResizeBoxRef.current = baseBox;
          initialResizeRotationRef.current = rot;
          return;
        }
      }

      // B: Check if clicked directly on any element (touch-tolerant)
      // Check in reverse zIndex (top to bottom)
      const sorted = [...elements].sort((a, b) => b.zIndex - a.zIndex);
      let clickedElement: WhiteboardElement | null = null;
      for (const el of sorted) {
        if (isPointInElement(canvasPoint, el, elTol)) {
          clickedElement = el;
          break;
        }
      }

      if (clickedElement) {
        // Element was clicked!
        if (e.shiftKey) {
          const next = new Set(selectedIds);
          if (next.has(clickedElement.id)) {
            if (clickedElement.groupId) {
              elements.forEach((el) => {
                if (el.groupId === clickedElement!.groupId) next.delete(el.id);
              });
            } else {
              next.delete(clickedElement.id);
            }
            setSelectedIds(next);
          } else {
            next.add(clickedElement.id);
            setSelectedIds(expandSelectionToGroups(next, elements));
          }
        } else if (!selectedIds.has(clickedElement.id)) {
          // Select clicked element and all elements in its group
          setSelectedIds(expandSelectionToGroups(new Set([clickedElement.id]), elements));
        }

        // Start Moving
        interactionModeRef.current = 'moving';
        return;
      }

      // C: Clicked empty canvas -> Clear selection or start Marquee
      if (!e.shiftKey) {
        setSelectedIds(new Set());
      }
      interactionModeRef.current = 'marquee';
      setSelectionBox({
        minX: canvasPoint.x,
        minY: canvasPoint.y,
        maxX: canvasPoint.x,
        maxY: canvasPoint.y,
        width: 0,
        height: 0,
      });
      return;
    }

    // 7. Lasso Selection Tool
    if (currentTool === 'lasso') {
      const clickedSelected = selectedElements.find((el) =>
        isPointInElement(canvasPoint, el, elTol)
      );

      if (clickedSelected) {
        interactionModeRef.current = 'moving';
        return;
      }

      if (!e.shiftKey) {
        setSelectedIds(new Set());
      }
      interactionModeRef.current = 'lasso';
      setLassoPoints([canvasPoint]);
      return;
    }
  };

  // Pointer Move
  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const screenPt = getScreenPointOnCanvas(e.clientX, e.clientY);

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, screenPt);
    }

    // Handle 2-finger touch pinch-to-zoom & pan on mobile/touchscreen
    if (activePointersRef.current.size >= 2 && interactionModeRef.current === 'two-finger-gesture') {
      const pts = Array.from(activePointersRef.current.values());
      const p1 = pts[0];
      const p2 = pts[1];
      const currentDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const currentCenter = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };

      if (initialPinchDistRef.current > 0) {
        const scale = currentDist / initialPinchDistRef.current;
        const initVp = initialPinchViewportRef.current;
        const targetZoom = Math.min(4.0, Math.max(0.15, initVp.zoom * scale));

        // Canvas point under the initial pinch center
        const initialCenterCanvas = screenToCanvas(
          initialPinchCenterRef.current.x,
          initialPinchCenterRef.current.y,
          initVp
        );

        // Project initial canvas point to current touch midpoint
        const newX = currentCenter.x - initialCenterCanvas.x * targetZoom;
        const newY = currentCenter.y - initialCenterCanvas.y * targetZoom;

        setViewport({ x: newX, y: newY, zoom: targetZoom });
      }
      return;
    }

    if (touchGestureActiveRef.current) {
      return;
    }

    const canvasPoint = screenToCanvas(screenPt.x, screenPt.y, viewport);

    if (currentTool === 'laser') {
      setLaserPointerPos(canvasPoint);
    }

    // If pointer NOT pressed, handle cursor & hover states
    if (!isPointerDownRef.current) {
      if (cropState) {
        const localPt = cropState.rotation
          ? rotatePoint(canvasPoint, cropState.pivotCenter, -cropState.rotation)
          : canvasPoint;
        const cb = cropState.cropBox;
        const cbBox: BoundingBox = {
          minX: cb.x,
          minY: cb.y,
          maxX: cb.x + cb.width,
          maxY: cb.y + cb.height,
          width: cb.width,
          height: cb.height,
        };
        const ch = getHandleAtPoint(localPt, cbBox, 12 / viewport.zoom);
        if (ch) {
          e.currentTarget.style.cursor = `${ch}-resize`;
          return;
        }
        if (
          localPt.x >= cb.x &&
          localPt.x <= cb.x + cb.width &&
          localPt.y >= cb.y &&
          localPt.y <= cb.y + cb.height
        ) {
          e.currentTarget.style.cursor = 'move';
          return;
        }
        e.currentTarget.style.cursor = 'default';
        return;
      }

      if (splitState) {
        const splitEl = elements.find(
          (el): el is ImageElement => el.id === splitState.elementId && el.type === 'image'
        );
        if (splitEl && splitState.mode !== 'grid') {
          const localPt = splitEl.rotation
            ? rotatePoint(canvasPoint, getElementCenter(splitEl), -splitEl.rotation)
            : canvasPoint;
          const insideImg =
            localPt.x >= splitEl.x &&
            localPt.x <= splitEl.x + splitEl.width &&
            localPt.y >= splitEl.y &&
            localPt.y <= splitEl.y + splitEl.height;
          if (insideImg) {
            e.currentTarget.style.cursor =
              splitState.mode === 'vertical' ? 'ew-resize' : 'ns-resize';
            return;
          }
        }
        e.currentTarget.style.cursor = 'default';
        return;
      }

      if (currentTool === 'select') {
        // Check handle & rotation hover if elements selected
        if (selectedElements.length > 0 && selectionFrame) {
          const { box: baseBox, rotation: rot } = selectionFrame;
          const pad = 6;
          const selBox: BoundingBox = {
            minX: baseBox.minX - pad,
            minY: baseBox.minY - pad,
            maxX: baseBox.maxX + pad,
            maxY: baseBox.maxY + pad,
            width: baseBox.width + pad * 2,
            height: baseBox.height + pad * 2,
          };

          // Check rotation handle hover
          if (isPointInRotationHandle(canvasPoint, selBox, viewport.zoom, rot, 14)) {
            e.currentTarget.style.cursor = 'grab';
            return;
          }

          // Check resize handles hover
          const handle = getHandleAtPoint(canvasPoint, selBox, 10 / viewport.zoom, rot);
          if (handle) {
            e.currentTarget.style.cursor = `${handle}-resize`;
            return;
          }
        }

        // Check element hover
        const sorted = [...elements].sort((a, b) => b.zIndex - a.zIndex);
        let hovered: string | null = null;
        for (const el of sorted) {
          if (isPointInElement(canvasPoint, el, 8 / viewport.zoom)) {
            hovered = el.id;
            break;
          }
        }

        if (hovered) {
          if (hoverClearTimerRef.current) {
            clearTimeout(hoverClearTimerRef.current);
            hoverClearTimerRef.current = null;
          }
          setHoveredId(hovered);
          e.currentTarget.style.cursor = selectedIds.has(hovered) ? 'move' : 'pointer';
        } else {
          if (!isHoveringImageToolbarRef.current) {
            const currentHoveredEl = hoveredId ? elements.find((el) => el.id === hoveredId) : null;
            if (currentHoveredEl?.type === 'image') {
              // Brief grace period so pointer moving onto the Crop/Split hover bar doesn't drop it
              if (!hoverClearTimerRef.current) {
                hoverClearTimerRef.current = setTimeout(() => {
                  hoverClearTimerRef.current = null;
                  if (!isHoveringImageToolbarRef.current) {
                    setHoveredId(null);
                  }
                }, 180);
              }
            } else {
              setHoveredId(null);
            }
          }
          e.currentTarget.style.cursor = 'default';
        }
      } else if (hoveredId) {
        setHoveredId(null);
      }
      return;
    }

    // Pointer IS pressed - handle active interaction mode
    hasMovedRef.current = true;

    switch (interactionModeRef.current) {
      case 'cropping': {
        if (!cropState || !cropHandleRef.current || !initialCropBoxRef.current) break;
        const cropEl = elements.find(
          (el): el is ImageElement => el.id === cropState.elementId && el.type === 'image'
        );
        const delta = {
          x: canvasPoint.x - dragStartCanvasPosRef.current.x,
          y: canvasPoint.y - dragStartCanvasPosRef.current.y,
        };
        const localDelta = cropState.rotation
          ? rotatePoint(delta, { x: 0, y: 0 }, -cropState.rotation)
          : delta;
        const init = initialCropBoxRef.current;
        const full = cropState.fullBox;
        const natW = cropEl ? cropEl.naturalWidth : 100;
        const natH = cropEl ? cropEl.naturalHeight : 100;
        const minW = Math.min(full.width, Math.max(24, (4 / Math.max(1, natW)) * full.width));
        const minH = Math.min(full.height, Math.max(24, (4 / Math.max(1, natH)) * full.height));

        let nextBox: CropBox;
        const ch = cropHandleRef.current;
        if (ch === 'move') {
          const nx = Math.max(full.x, Math.min(full.x + full.width - init.width, init.x + localDelta.x));
          const ny = Math.max(full.y, Math.min(full.y + full.height - init.height, init.y + localDelta.y));
          nextBox = { x: nx, y: ny, width: init.width, height: init.height };
        } else {
          let left = init.x;
          let top = init.y;
          let right = init.x + init.width;
          let bottom = init.y + init.height;

          if (ch.includes('w')) {
            left = Math.min(right - minW, Math.max(full.x, init.x + localDelta.x));
          }
          if (ch.includes('e')) {
            right = Math.max(left + minW, Math.min(full.x + full.width, init.x + init.width + localDelta.x));
          }
          if (ch.includes('n')) {
            top = Math.min(bottom - minH, Math.max(full.y, init.y + localDelta.y));
          }
          if (ch.includes('s')) {
            bottom = Math.max(top + minH, Math.min(full.y + full.height, init.y + init.height + localDelta.y));
          }
          nextBox = { x: left, y: top, width: right - left, height: bottom - top };
        }
        setCropState((prev) => (prev ? { ...prev, cropBox: nextBox } : null));
        break;
      }

      case 'splitting': {
        if (!splitState) break;
        const splitEl = elements.find(
          (el): el is ImageElement => el.id === splitState.elementId && el.type === 'image'
        );
        if (!splitEl || splitState.mode === 'grid') break;
        const localPt = splitEl.rotation
          ? rotatePoint(canvasPoint, getElementCenter(splitEl), -splitEl.rotation)
          : canvasPoint;
        const nextRatio =
          splitState.mode === 'vertical'
            ? (localPt.x - splitEl.x) / Math.max(1, splitEl.width)
            : (localPt.y - splitEl.y) / Math.max(1, splitEl.height);
        setSplitState((prev) =>
          prev ? { ...prev, ratio: Math.max(0.1, Math.min(0.9, nextRatio)) } : null
        );
        break;
      }

      case 'panning': {
        const dx = screenPt.x - dragStartScreenPosRef.current.x;
        const dy = screenPt.y - dragStartScreenPosRef.current.y;
        dragStartScreenPosRef.current = screenPt;
        setViewport((prev) => ({
          ...prev,
          x: prev.x + dx,
          y: prev.y + dy,
        }));
        break;
      }

      case 'erasing': {
        eraseAtPoint(canvasPoint, e.pointerType === 'touch');
        break;
      }

      case 'laser': {
        const trailId = activeLaserTrailIdRef.current;
        if (!trailId) break;
        const now = performance.now();
        setLaserTrails((prev) =>
          prev.map((trail) =>
            trail.id === trailId
              ? {
                  ...trail,
                  points: [...trail.points, { x: canvasPoint.x, y: canvasPoint.y, timestamp: now }],
                }
              : trail
          )
        );
        break;
      }

      case 'drawing': {
        if (!currentDraft) break;
        if (currentDraft.type === 'stroke') {
          // Add point to stroke
          setCurrentDraft((prev) => {
            if (!prev || prev.type !== 'stroke') return prev;
            return {
              ...prev,
              points: [...prev.points, canvasPoint],
            };
          });
        } else if (currentDraft.type === 'shape') {
          // Update width/height of shape
          setCurrentDraft((prev) => {
            if (!prev || prev.type !== 'shape') return prev;
            return {
              ...prev,
              width: canvasPoint.x - prev.x,
              height: canvasPoint.y - prev.y,
            };
          });
        }
        break;
      }

      case 'moving': {
        // Move all selected elements with smart alignment snapping
        const rawDx = canvasPoint.x - dragStartCanvasPosRef.current.x;
        const rawDy = canvasPoint.y - dragStartCanvasPosRef.current.y;
        const activeSel = selectedIdsRef.current;

        const selectedSnapshot = initialElementsSnapshotRef.current.filter((e) => activeSel.has(e.id));
        const snapThreshold = 6 / viewport.zoom;
        const { snappedDx, snappedDy, guides } = calculateAlignmentSnap(
          selectedSnapshot,
          initialElementsSnapshotRef.current,
          rawDx,
          rawDy,
          snapThreshold
        );

        setAlignmentGuides(guides);

        setElements(
          initialElementsSnapshotRef.current.map((el) => {
            if (activeSel.has(el.id)) {
              return moveElement(el, snappedDx, snappedDy);
            }
            return el;
          })
        );
        break;
      }

      case 'resizing': {
        const handle = activeResizeHandleRef.current;
        const origBox = initialResizeBoxRef.current;
        const frameRot = initialResizeRotationRef.current;
        if (!handle || !origBox) break;

        const delta = {
          x: canvasPoint.x - dragStartCanvasPosRef.current.x,
          y: canvasPoint.y - dragStartCanvasPosRef.current.y,
        };

        const activeSel = selectedIdsRef.current;
        const isGroupResize = activeSel.size > 1;
        const updated = initialElementsSnapshotRef.current.map((el) => {
          if (!activeSel.has(el.id)) return el;
          return resizeElement(el, origBox, handle, delta, frameRot, isGroupResize);
        });

        setElements(updated);
        break;
      }

      case 'rotating': {
        const center = rotationCenterRef.current;
        const currentAngle = Math.atan2(canvasPoint.y - center.y, canvasPoint.x - center.x);
        const angleDeltaRad = currentAngle - initialRotationAngleRef.current;
        const rawDeltaDeg = (angleDeltaRad * 180) / Math.PI;

        let targetFrameRot = normalizeAngle(initialGroupRotationRef.current + rawDeltaDeg);
        if (e.shiftKey) {
          targetFrameRot = normalizeAngle(Math.round(targetFrameRot / 15) * 15);
        }

        const effectiveDeltaDeg = targetFrameRot - initialGroupRotationRef.current;
        const activeSel = selectedIdsRef.current;

        const updated = initialElementsSnapshotRef.current.map((el) => {
          if (activeSel.has(el.id)) {
            return rotateElementAroundPoint(el, center, effectiveDeltaDeg, targetFrameRot);
          }
          return el;
        });

        setElements(updated);
        break;
      }

      case 'marquee': {
        const start = dragStartCanvasPosRef.current;
        const minX = Math.min(start.x, canvasPoint.x);
        const minY = Math.min(start.y, canvasPoint.y);
        const maxX = Math.max(start.x, canvasPoint.x);
        const maxY = Math.max(start.y, canvasPoint.y);
        const box: BoundingBox = {
          minX,
          minY,
          maxX,
          maxY,
          width: maxX - minX,
          height: maxY - minY,
        };
        setSelectionBox(box);

        // Dynamically select elements intersecting box
        const matchingIds = new Set<string>();
        for (const el of elements) {
          if (isElementInBox(el, box)) {
            matchingIds.add(el.id);
          }
        }
        setSelectedIds(expandSelectionToGroups(matchingIds, elements));
        break;
      }

      case 'lasso': {
        setLassoPoints((prev) => {
          if (!prev || prev.length === 0) return [canvasPoint];
          const last = prev[prev.length - 1];
          if (distance(last, canvasPoint) >= 3 / viewport.zoom) {
            return [...prev, canvasPoint];
          }
          return prev;
        });
        break;
      }
    }
  };

  // Pointer Up
  const handlePointerUp = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    if (e) {
      if (e.pointerId !== undefined) {
        activePointersRef.current.delete(e.pointerId);
      }
      if (e.currentTarget && e.pointerId !== undefined) {
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore if pointer capture already lost
        }
      }
    }

    // Reset touch gesture flag when all fingers are lifted
    if (activePointersRef.current.size === 0) {
      touchGestureActiveRef.current = false;
    }

    // If we were in a two-finger pinch/pan gesture, don't execute single-finger actions
    if (interactionModeRef.current === 'two-finger-gesture') {
      if (activePointersRef.current.size === 0) {
        interactionModeRef.current = 'none';
        isPointerDownRef.current = false;
      }
      return;
    }

    isPointerDownRef.current = false;
    activeLaserTrailIdRef.current = null;
    if (e?.pointerType === 'touch') {
      setLaserPointerPos(null);
    }
    const mode = interactionModeRef.current;
    interactionModeRef.current = 'none';
    setSelectionBox(null);
    setAlignmentGuides([]);

    // 1. Commit stroke or shape
    if (mode === 'drawing' && currentDraft) {
      if (currentDraft.type === 'stroke' && currentDraft.points.length > 0) {
        pushState([...elements, currentDraft]);
      } else if (currentDraft.type === 'shape') {
        const minSize = 4;
        if (Math.abs(currentDraft.width) >= minSize || Math.abs(currentDraft.height) >= minSize) {
          pushState([...elements, currentDraft]);
        }
      }
      setCurrentDraft(null);
      setSelectedIds(new Set());
    }

    // 2. Commit movement, resize, or rotation to history
    if ((mode === 'moving' || mode === 'resizing' || mode === 'rotating') && hasMovedRef.current) {
      pushState(elements);
    }

    // 3. Commit eraser changes
    if (mode === 'erasing' && erasedAnyRef.current) {
      pushState(elements);
    }

    // 4. Commit Lasso selection
    if (mode === 'lasso' && lassoPoints && lassoPoints.length >= 3) {
      let polyMinX = Infinity;
      let polyMaxX = -Infinity;
      let polyMinY = Infinity;
      let polyMaxY = -Infinity;
      for (const p of lassoPoints) {
        if (p.x < polyMinX) polyMinX = p.x;
        if (p.x > polyMaxX) polyMaxX = p.x;
        if (p.y < polyMinY) polyMinY = p.y;
        if (p.y > polyMaxY) polyMaxY = p.y;
      }
      const polyBox: BoundingBox = {
        minX: polyMinX,
        minY: polyMinY,
        maxX: polyMaxX,
        maxY: polyMaxY,
        width: polyMaxX - polyMinX,
        height: polyMaxY - polyMinY,
      };

      const matchingIds = new Set<string>(e?.shiftKey ? selectedIds : []);
      for (const el of elements) {
        if (isElementInLasso(el, lassoPoints, polyBox)) {
          matchingIds.add(el.id);
        }
      }
      setSelectedIds(expandSelectionToGroups(matchingIds, elements));
    }
    setLassoPoints(null);
  };

  // Erase helper (touch-aware tolerance)
  const eraseAtPoint = (point: Point, isTouch = false) => {
    const tolerance = (isTouch ? 22 : 12) / viewport.zoom;
    const remaining = elements.filter((el) => !isPointInElement(point, el, tolerance));
    if (remaining.length !== elements.length) {
      erasedAnyRef.current = true;
      setElements(remaining);
      // Remove erased ids from selected
      setSelectedIds((prev) => {
        const next = new Set<string>();
        for (const el of remaining) {
          if (prev.has(el.id)) next.add(el.id);
        }
        return next;
      });
    }
  };

  // Double click on canvas: Edit text or sticky note, or create quick text
  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const screenPt = getScreenPointOnCanvas(e.clientX, e.clientY);
    const canvasPoint = screenToCanvas(screenPt.x, screenPt.y, viewport);
    const sorted = [...elements].sort((a, b) => b.zIndex - a.zIndex);

    for (const el of sorted) {
      if (isPointInElement(canvasPoint, el, 8 / viewport.zoom)) {
        if (el.type === 'text') {
          setEditingState({
            id: el.id,
            type: 'text',
            canvasX: el.x,
            canvasY: el.y,
            initialText: el.text,
            fontSize: el.fontSize,
            color: el.color,
            rotation: el.rotation,
          });
          return;
        } else if (el.type === 'note') {
          setEditingState({
            id: el.id,
            type: 'note',
            canvasX: el.x,
            canvasY: el.y,
            initialText: el.text,
            fontSize: el.fontSize,
            color: el.textColor,
            bgColor: el.color,
            width: el.width,
            height: el.height,
            rotation: el.rotation,
          });
          return;
        }
      }
    }
  };

  // Inline editor commit
  const handleCommitText = (text: string) => {
    if (!editingState) return;
    const trimmed = text.trim();

    if (!trimmed) {
      // If editing existing and emptied, delete it
      if (editingState.id) {
        pushState(elements.filter((el) => el.id !== editingState.id));
      }
      setSelectedIds(new Set());
      setEditingState(null);
      setCurrentTool('select');
      return;
    }

    if (editingState.id) {
      const updated = elements.map((el) => {
        if (el.id !== editingState.id) return el;
        if (el.type === 'text') {
          const lines = trimmed.split('\n');
          const maxLen = Math.max(...lines.map((l) => l.length));
          const estWidth = Math.max(80, maxLen * (el.fontSize * 0.6) + 20);
          const estHeight = Math.max(30, lines.length * (el.fontSize * 1.35) + 6);
          return { ...el, text: trimmed, width: estWidth, height: estHeight };
        }
        if (el.type === 'note') {
          return { ...el, text: trimmed };
        }
        return el;
      });
      pushState(updated);
    }

    setSelectedIds(new Set());
    setEditingState(null);
    setCurrentTool('select');
  };

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if currently typing in an input, textarea, or contenteditable
      if (
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement ||
        (document.activeElement instanceof HTMLElement &&
          document.activeElement.isContentEditable)
      ) {
        return;
      }

      // Spacebar hold for temporary Pan
      if (e.code === 'Space' && !isSpacePressedRef.current) {
        isSpacePressedRef.current = true;
        if (canvasRef.current) {
          canvasRef.current.style.cursor = 'grab';
        }
      }

      // Undo / Redo
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      // Zoom In (Ctrl + + / Ctrl + =)
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        handleZoomIn();
        return;
      }

      // Zoom Out (Ctrl + - / Ctrl + _)
      if ((e.ctrlKey || e.metaKey) && (e.key === '-' || e.key === '_')) {
        e.preventDefault();
        handleZoomOut();
        return;
      }

      // Reset Zoom (Ctrl + 0)
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        setViewport({ x: 0, y: 0, zoom: 1 });
        return;
      }

      // Select All Shapes & Elements (Ctrl+A / Cmd+A)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        if (elements.length > 0) {
          setCurrentTool('select');
          setSelectedIds(new Set(elements.map((el) => el.id)));
        }
        return;
      }

      // Copy (Ctrl+C / Cmd+C)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        copySelectedElements();
        return;
      }

      // Cut (Ctrl+X / Cmd+X)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        cutSelectedElements();
        return;
      }

      // Paste (Ctrl+V / Cmd+V): let native paste event handle images/system clipboard first,
      // with a short fallback for environments where paste events don't fire on non-editable canvas.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v') {
        const keydownAt = Date.now();
        if (pasteFallbackTimerRef.current) {
          clearTimeout(pasteFallbackTimerRef.current);
        }
        pasteFallbackTimerRef.current = setTimeout(() => {
          pasteFallbackTimerRef.current = null;
          if (pasteEventHandledAtRef.current < keydownAt && clipboardElementsRef.current.length > 0) {
            pasteElements();
          }
        }, 40);
        return;
      }

      // Duplicate
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelectedElements();
        return;
      }

      // Delete
      if (e.key === 'Backspace' || e.key === 'Delete') {
        if (selectedIds.size > 0) {
          e.preventDefault();
          deleteSelectedElements();
        }
        return;
      }

      // Toggle settings popup (Tab)
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setIsPropertiesOpen((prev) => !prev);
        return;
      }

      // Deselect / Escape
      if (e.key === 'Escape') {
        if (cropState) {
          setCropState(null);
          return;
        }
        if (splitState) {
          setSplitState(null);
          return;
        }
        if (isShapeMenuOpen) {
          setIsShapeMenuOpen(false);
          return;
        }
        if (isPropertiesOpen) {
          setIsPropertiesOpen(false);
          return;
        }
        setSelectedIds(new Set());
        setCurrentDraft(null);
        setEditingState(null);
        return;
      }

      // Enter confirms Crop or Split mode when active
      if (e.key === 'Enter' && !isShapeMenuOpen) {
        if (cropState) {
          e.preventDefault();
          applyCrop();
          return;
        }
        if (splitState) {
          e.preventDefault();
          applySplit();
          return;
        }
      }

      // Arrow keys and Enter when shapes menu is open
      if (isShapeMenuOpen) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
          e.preventDefault();
          setHighlightedShapeIndex((prev) => (prev + 1) % 4);
          return;
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
          e.preventDefault();
          setHighlightedShapeIndex((prev) => (prev - 1 + 4) % 4);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const shapeList: ToolType[] = ['rectangle', 'circle', 'arrow', 'line'];
          const chosen = shapeList[highlightedShapeIndex] || 'rectangle';
          setActiveShape(chosen);
          setCurrentTool(chosen);
          setIsShapeMenuOpen(false);
          return;
        }
      }

      // Arrow keys nudge selected (when shapes menu is closed)
      if (selectedIds.size > 0 && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 2;
        let dx = 0;
        let dy = 0;
        if (e.key === 'ArrowUp') dy = -step;
        if (e.key === 'ArrowDown') dy = step;
        if (e.key === 'ArrowLeft') dx = -step;
        if (e.key === 'ArrowRight') dx = step;

        const updated = elements.map((el) => {
          if (selectedIds.has(el.id)) {
            return moveElement(el, dx, dy);
          }
          return el;
        });
        pushState(updated);
        return;
      }

      // Grouping: Ctrl+G (Group) / Ctrl+Shift+G (Ungroup)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (e.shiftKey) {
          handleUngroup();
        } else {
          handleGroup();
        }
        return;
      }

      // Hold down 5 to expand shapes menu
      if (e.key === '5') {
        if (!key5IsPressedRef.current) {
          key5IsPressedRef.current = true;
          key5HeldLongEnoughRef.current = false;
          if (key5HoldTimerRef.current) clearTimeout(key5HoldTimerRef.current);
          key5HoldTimerRef.current = setTimeout(() => {
            key5HeldLongEnoughRef.current = true;
            setIsShapeMenuOpen(true);
            const shapeList: ToolType[] = ['rectangle', 'circle', 'arrow', 'line'];
            const curIdx = shapeList.indexOf(activeShape);
            setHighlightedShapeIndex(curIdx >= 0 ? curIdx : 0);
          }, 220);
        } else if (e.repeat) {
          key5HeldLongEnoughRef.current = true;
          setIsShapeMenuOpen(true);
        }
        return;
      }

      // Tool shortcuts (1 - 8) & letter aliases:
      // Group 1: 1/V (Select), 2/Q (Lasso)
      // Group 2: 3/P (Pen), 4/H (Highlighter), 5/S (Shapes)
      // Group 3: 6/T (Text), 7/N (Sticky Note)
      // Group 4: 8/M (Free Hand Pan)
      switch (e.key.toLowerCase()) {
        case '1':
        case 'v':
          setCurrentTool('select');
          break;
        case '2':
        case 'q':
          setCurrentTool('lasso');
          break;
        case '3':
        case 'p':
          setCurrentTool('pen');
          break;
        case '4':
        case 'h':
          setCurrentTool('highlighter');
          break;
        case '5':
        case 's':
          setCurrentTool(activeShape);
          break;
        case 'r':
          setActiveShape('rectangle');
          setCurrentTool('rectangle');
          break;
        case 'c':
          setActiveShape('circle');
          setCurrentTool('circle');
          break;
        case 'a':
          setActiveShape('arrow');
          setCurrentTool('arrow');
          break;
        case 'l':
          setActiveShape('line');
          setCurrentTool('line');
          break;
        case '6':
        case 't':
          e.preventDefault();
          setCurrentTool('text');
          setSelectedIds(new Set());
          break;
        case '7':
        case 'n':
          e.preventDefault();
          setCurrentTool('note');
          setSelectedIds(new Set());
          break;
        case 'i':
          if (!e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            imageInputRef.current?.click();
          }
          break;
        case '8':
        case 'm':
          e.preventDefault();
          setCurrentTool('pan');
          break;
        case '9':
        case 'k':
          e.preventDefault();
          setCurrentTool('laser');
          setSelectedIds(new Set());
          break;
        case 'e':
          setCurrentTool('eraser');
          break;
        case 'g':
          if (!e.ctrlKey && !e.metaKey) {
            setGridType((prev) => (prev === 'dots' ? 'grid' : prev === 'grid' ? 'none' : 'dots'));
          }
          break;
        case '?':
          setShortcutsModalOpen(true);
          break;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        isSpacePressedRef.current = false;
        if (canvasRef.current) {
          canvasRef.current.style.cursor = currentTool === 'select' ? 'default' : 'crosshair';
        }
      }

      if (e.key === '5') {
        if (key5HoldTimerRef.current) {
          clearTimeout(key5HoldTimerRef.current);
          key5HoldTimerRef.current = null;
        }
        if (!key5HeldLongEnoughRef.current) {
          // Quick tap
          if (!isShapeMenuOpen) {
            setCurrentTool(activeShape);
          } else {
            // Already open: cycle to next shape!
            setHighlightedShapeIndex((prev) => (prev + 1) % 4);
          }
        }
        key5IsPressedRef.current = false;
        key5HeldLongEnoughRef.current = false;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [
    undo,
    redo,
    copySelectedElements,
    cutSelectedElements,
    pasteElements,
    duplicateSelectedElements,
    deleteSelectedElements,
    selectedIds,
    elements,
    currentTool,
    activeShape,
    isShapeMenuOpen,
    isPropertiesOpen,
    highlightedShapeIndex,
    pushState,
    cropState,
    splitState,
    applyCrop,
    applySplit,
  ]);

  // Export as PNG (memoized)
  const handleExportPNG = useCallback(() => {
    const exportCanvas = document.createElement('canvas');
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return;

    // Calculate bounding box of all elements with padding
    const box = getCombinedBoundingBox(elements);
    const pad = 60;
    const exportW = box ? Math.max(800, box.width + pad * 2) : canvasDimensions.width;
    const exportH = box ? Math.max(600, box.height + pad * 2) : canvasDimensions.height;

    const dpr = 2; // Crisp 2x export
    exportCanvas.width = exportW * dpr;
    exportCanvas.height = exportH * dpr;
    ctx.scale(dpr, dpr);

    const exportViewport: Viewport = box
      ? {
          x: pad - box.minX,
          y: pad - box.minY,
          zoom: 1,
        }
      : viewport;

    renderWhiteboard(ctx, exportW, exportH, {
      elements,
      selectedIds: new Set(),
      hoveredId: null,
      viewport: exportViewport,
      isDark,
      gridType: 'none', // Clean background without grid
    });

    const url = exportCanvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `whiteboard-${Date.now()}.png`;
    a.click();
  }, [elements, canvasDimensions, viewport, isDark]);

  // Export as JSON file (memoized, embeds image assets when present)
  const handleExportJSON = useCallback(async () => {
    const imageAssetIds = elements
      .filter((el): el is ImageElement => el.type === 'image')
      .map((el) => el.assetId);

    let payload: unknown = elements;
    if (imageAssetIds.length > 0) {
      const assets = await exportAssetsAsDataUrls(imageAssetIds);
      payload = { version: 1, elements, assets };
    }

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `whiteboard-backup-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [elements]);

  // Import from JSON file (memoized, supports Undo)
  const handleImportJSON = useCallback(
    (importedElements: WhiteboardElement[]) => {
      setSelectedIds(new Set());
      setCropState(null);
      setSplitState(null);
      pushState(importedElements);
    },
    [pushState, setSelectedIds]
  );

  // Resolve active image for hover / crop / split floating overlay
  const activeOverlayData = useMemo(() => {
    if (cropState) {
      const el = elements.find(
        (item): item is ImageElement => item.id === cropState.elementId && item.type === 'image'
      );
      if (el) return { image: el, mode: 'crop' as const };
    }
    if (splitState) {
      const el = elements.find(
        (item): item is ImageElement => item.id === splitState.elementId && item.type === 'image'
      );
      if (el) return { image: el, mode: 'split' as const };
    }
    if (!editingState && !isPointerDownRef.current && currentTool === 'select') {
      const hoveredEl = hoveredId ? elements.find((e) => e.id === hoveredId) : null;
      if (hoveredEl?.type === 'image') {
        return { image: hoveredEl, mode: 'hover' as const };
      }
      if (selectedElements.length === 1 && selectedElements[0].type === 'image') {
        return { image: selectedElements[0], mode: 'hover' as const };
      }
    }
    return { image: null, mode: 'hover' as const };
  }, [cropState, splitState, elements, editingState, currentTool, hoveredId, selectedElements]);

  useEffect(() => {
    if (!activeOverlayData.image) {
      isHoveringImageToolbarRef.current = false;
      if (hoverClearTimerRef.current) {
        clearTimeout(hoverClearTimerRef.current);
        hoverClearTimerRef.current = null;
      }
    }
  }, [activeOverlayData.image]);

  const isActiveOverlayImageCropped = Boolean(
    activeOverlayData.image &&
      (activeOverlayData.image.cropX > 0 ||
        activeOverlayData.image.cropY > 0 ||
        activeOverlayData.image.cropWidth < activeOverlayData.image.naturalWidth ||
        activeOverlayData.image.cropHeight < activeOverlayData.image.naturalHeight)
  );

  const getCanvasCursor = () => {
    if (isSpacePressedRef.current || currentTool === 'pan') return 'grab';
    if (currentTool === 'eraser' || currentTool === 'laser') return 'crosshair';
    if (currentTool === 'text') return 'text';
    if (currentTool === 'pen' || currentTool === 'highlighter' || currentTool === 'lasso') return 'crosshair';
    if (['rectangle', 'circle', 'line', 'arrow', 'note'].includes(currentTool)) return 'crosshair';
    return 'default';
  };

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const files = e.dataTransfer?.files;
        if (files && files.length > 0) {
          const screenPt = getScreenPointOnCanvas(e.clientX, e.clientY);
          const canvasPt = screenToCanvas(screenPt.x, screenPt.y, viewport);
          void addImageFiles(files, canvasPt);
        }
      }}
      className={`relative w-screen h-screen overflow-hidden select-none font-['Plus_Jakarta_Sans'] ${isDark ? 'dark bg-[#0f1117]' : 'bg-[#f8fafc]'}`}
    >
      {/* Hidden File Input for Image Upload */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
        multiple
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            void addImageFiles(files);
          }
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Subtle Drag-Over Drop Prompt */}
      {isDraggingFile && (
        <div className="absolute inset-4 z-40 pointer-events-none rounded-2xl border-2 border-dashed border-indigo-500 bg-indigo-500/10 backdrop-blur-[2px] flex items-center justify-center">
          <div className="px-4 py-2.5 rounded-xl bg-white/95 dark:bg-zinc-900/95 shadow-xl border border-indigo-200 dark:border-indigo-800 text-sm font-medium text-indigo-700 dark:text-indigo-300">
            Drop image to add to board (max 5 MB)
          </div>
        </div>
      )}

      {/* Non-blocking Toast Banner */}
      {toastMessage && (
        <div
          role="status"
          className={`absolute top-16 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-xl shadow-lg border text-xs font-medium backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-150 ${
            toastMessage.tone === 'error'
              ? 'bg-red-50/95 dark:bg-red-950/90 border-red-200 dark:border-red-800 text-red-700 dark:text-red-200'
              : 'bg-white/95 dark:bg-zinc-900/95 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200'
          }`}
        >
          {toastMessage.text}
        </div>
      )}

      {/* 1. Top Header */}
      <TopHeader
        isDark={isDark}
        onToggleTheme={() => setIsDark((prev) => !prev)}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        onClear={() => {
          setCropState(null);
          setSplitState(null);
          clearBoard();
        }}
        gridType={gridType}
        onCycleGrid={() => {
          setGridType((g) => (g === 'dots' ? 'grid' : g === 'grid' ? 'none' : 'dots'));
        }}
        viewport={viewport}
        onResetZoom={() => setViewport({ x: 0, y: 0, zoom: 1 })}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onOpenShortcuts={() => setShortcutsModalOpen(true)}
        onOpenWhatsNew={() => setWhatsNewOpen(true)}
        onExportPNG={handleExportPNG}
        onExportJSON={handleExportJSON}
        onImportJSON={handleImportJSON}
        elementsCount={elements.length}
        selectedCount={selectedIds.size}
      />

      {/* 2. Left / Contextual Properties Bar */}
      <PropertiesBar
        currentTool={currentTool}
        selectedElements={selectedElements}
        penSize={penSize}
        onChangePenSize={handlePropPenSizeChange}
        fontSize={fontSize}
        onChangeFontSize={handlePropFontSizeChange}
        currentColor={activeToolColor}
        onChangeColor={handlePropColorChange}
        strokeStyle={strokeStyle}
        onChangeStrokeStyle={handlePropStrokeStyleChange}
        fillColor={fillColor}
        onChangeFillColor={setFillColor}
        isDark={isDark}
        onDuplicate={duplicateSelectedElements}
        onDelete={deleteSelectedElements}
        onBringToFront={bringToFront}
        onDeselect={() => setSelectedIds(new Set())}
        onGroup={handleGroup}
        onUngroup={handleUngroup}
        canGroup={selectedIds.size >= 2 && !isSingleGroupSelected}
        canUngroup={selectedElements.some((el) => Boolean(el.groupId))}
        onRotateCW={handleRotateCW}
        onRotateCCW={handleRotateCCW}
        onResetRotation={handleResetRotation}
        currentRotation={selectionFrame ? selectionFrame.rotation : 0}
        isOpen={isPropertiesOpen}
        onOpenChange={setIsPropertiesOpen}
      />

      {/* 3. Main High-Performance Canvas */}
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => setLaserPointerPos(null)}
        onDoubleClick={handleDoubleClick}
        style={{ cursor: getCanvasCursor() }}
        className="absolute inset-0 w-full h-full block touch-none"
      />

      {/* 3b. Image Hover Actions (Crop / Split) & Mode Confirmation Bar */}
      <ImageActionOverlay
        targetImage={activeOverlayData.image}
        viewport={viewport}
        canvasWidth={canvasDimensions.width}
        canvasHeight={canvasDimensions.height}
        mode={activeOverlayData.mode}
        isSelected={Boolean(activeOverlayData.image && selectedIds.has(activeOverlayData.image.id))}
        cropBox={cropState?.cropBox ?? null}
        cropPivotCenter={cropState?.pivotCenter ?? null}
        cropRotation={cropState?.rotation ?? 0}
        isAlreadyCropped={isActiveOverlayImageCropped}
        splitMode={splitState?.mode || 'vertical'}
        onStartCrop={startCropMode}
        onStartSplit={startSplitMode}
        onApplyCrop={applyCrop}
        onResetCrop={resetCropBox}
        onCancelMode={() => {
          if (hoverClearTimerRef.current) {
            clearTimeout(hoverClearTimerRef.current);
            hoverClearTimerRef.current = null;
          }
          isHoveringImageToolbarRef.current = false;
          setHoveredId(null);
          setCropState(null);
          setSplitState(null);
        }}
        onChangeSplitMode={(m) =>
          setSplitState((prev) => (prev ? { ...prev, mode: m, ratio: 0.5 } : null))
        }
        onApplySplit={applySplit}
        onToolbarPointerEnter={() => {
          isHoveringImageToolbarRef.current = true;
          if (hoverClearTimerRef.current) {
            clearTimeout(hoverClearTimerRef.current);
            hoverClearTimerRef.current = null;
          }
        }}
        onToolbarPointerLeave={() => {
          isHoveringImageToolbarRef.current = false;
        }}
      />

      {/* 4. Inline Text / Sticky Note Editor */}
      {editingState && (
        <InlineTextEditor
          editingState={editingState}
          viewport={viewport}
          isDark={isDark}
          onCommit={handleCommitText}
          onCancel={() => {
            setEditingState(null);
            setSelectedIds(new Set());
            setCurrentTool('select');
          }}
        />
      )}

      {/* 5. Primary Bottom Floating Toolbar */}
      <Toolbar
        currentTool={currentTool}
        onSelectTool={(tool) => {
          setCurrentTool(tool);
          setCropState(null);
          setSplitState(null);
          if (['rectangle', 'circle', 'arrow', 'line'].includes(tool)) {
            setActiveShape(tool);
          }
          if (tool !== 'select') {
            setSelectedIds(new Set());
          }
        }}
        activeShape={activeShape}
        setActiveShape={setActiveShape}
        isShapeMenuOpen={isShapeMenuOpen}
        setIsShapeMenuOpen={setIsShapeMenuOpen}
        highlightedShapeIndex={highlightedShapeIndex}
        setHighlightedShapeIndex={setHighlightedShapeIndex}
        onAddImage={() => imageInputRef.current?.click()}
        isDark={isDark}
      />

      {/* 6. Helpful Quick Status Bar at bottom right */}
      <div className="absolute bottom-4 right-4 z-20 pointer-events-none hidden md:flex items-center gap-2 text-xs text-slate-400 dark:text-zinc-500 font-mono">
        <span className="bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xs px-2.5 py-1 rounded-lg border border-slate-200/50 dark:border-zinc-800/50">
          Tools (1-8) · {currentTool === 'select' ? '1: Select & Move' : `Active: ${currentTool}`} · Space+drag to pan
        </span>
      </div>

      {/* 7. Keyboard Shortcuts Modal */}
      <KeyboardShortcutsModal
        isOpen={shortcutsModalOpen}
        onClose={() => setShortcutsModalOpen(false)}
      />

      {/* 8. What's New / One-Time Update Modal */}
      <WhatsNewModal
        isOpen={whatsNewOpen}
        onClose={() => {
          try {
            localStorage.setItem('worb_last_seen_version', CURRENT_APP_VERSION);
          } catch {
            // Ignore if localStorage unavailable
          }
          setWhatsNewOpen(false);
        }}
        onOpenShortcuts={() => setShortcutsModalOpen(true)}
      />
    </div>
  );
}
