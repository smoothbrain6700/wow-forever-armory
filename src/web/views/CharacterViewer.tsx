import { useEffect, useRef, useState } from "preact/hooks";
import { clampPan } from "../../shared/viewer-pan";
import {
  alphaBounds,
  defaultRenderBounds,
  fitCharacterBounds,
  rotatedSize,
  type CharacterFit,
  type RenderBounds,
} from "../../shared/render-bounds";

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const PAN_STEP = 24;
const ZOOM_STEP = 1.2;

interface ViewState {
  scale: number;
  x: number;
  y: number;
  rotation: number;
}

const RESET: ViewState = { scale: 1, x: 0, y: 0, rotation: 0 };

type LoadState = "loading" | "ready" | "failed";

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function fullscreenElement(): Element | null {
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function measureImageBounds(image: HTMLImageElement): RenderBounds | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context || canvas.width <= 0 || canvas.height <= 0) return null;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return alphaBounds(pixels.data, canvas.width, canvas.height);
  } catch {
    return null;
  }
}

export function CharacterViewer(props: { renderUrl: string | null; renderBounds?: RenderBounds | null; label: string; alt: string }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const viewRef = useRef<ViewState>(RESET);
  const fitRef = useRef<CharacterFit | null>(null);
  const boundsRef = useRef<RenderBounds | null>(props.renderBounds ?? null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; scale: number } | null>(null);
  const nativeFullscreen = useRef(false);
  const fullscreenRef = useRef(false);
  const fullscreenGen = useRef(0);
  const [view, setView] = useState<ViewState>(RESET);
  const [fit, setFit] = useState<CharacterFit | null>(null);
  const [bounds, setBounds] = useState<RenderBounds | null>(props.renderBounds ?? null);
  const [fullscreen, setFullscreen] = useState(false);
  const [loadState, setLoadState] = useState<LoadState>(props.renderUrl ? "loading" : "failed");

  function setFullscreenState(next: boolean) {
    fullscreenRef.current = next;
    setFullscreen(next);
  }

  function clampView(next: ViewState): ViewState {
    const stage = stageRef.current;
    const currentFit = fitRef.current;
    if (!stage || !currentFit) return next;
    const size = rotatedSize(currentFit.boundsWidth * next.scale, currentFit.boundsHeight * next.scale, next.rotation);
    const pan = clampPan(next.x, next.y, stage.clientWidth, stage.clientHeight, size.width, size.height);
    return { ...next, x: pan.x, y: pan.y };
  }

  function commit(next: ViewState) {
    const clamped = clampView(next);
    viewRef.current = clamped;
    setView(clamped);
  }

  function resetView() {
    commit(RESET);
  }

  function zoomBy(factor: number) {
    const current = viewRef.current;
    commit({ ...current, scale: clamp(current.scale * factor, MIN_SCALE, MAX_SCALE) });
  }

  function applyFit() {
    const stage = stageRef.current;
    const image = imageRef.current;
    if (!stage || !image || image.naturalWidth <= 0 || image.naturalHeight <= 0) return;
    if (stage.clientWidth < 2 || stage.clientHeight < 2) return;
    const nextBounds = boundsRef.current ?? defaultRenderBounds(image.naturalWidth, image.naturalHeight);
    boundsRef.current = nextBounds;
    setBounds(nextBounds);
    const next = fitCharacterBounds(stage.clientWidth, stage.clientHeight, image.naturalWidth, image.naturalHeight, nextBounds);
    fitRef.current = next;
    setFit(next);
    commit(viewRef.current);
  }

  function resolveBounds(image: HTMLImageElement) {
    if (props.renderBounds) {
      boundsRef.current = props.renderBounds;
      return;
    }
    boundsRef.current = measureImageBounds(image) ?? defaultRenderBounds(image.naturalWidth, image.naturalHeight);
  }

  useEffect(() => {
    viewRef.current = RESET;
    setView(RESET);
    fitRef.current = null;
    setFit(null);
    boundsRef.current = props.renderBounds ?? null;
    setBounds(props.renderBounds ?? null);
    const image = imageRef.current;
    if (!props.renderUrl) {
      setLoadState("failed");
      return;
    }
    if (image?.complete && image.naturalWidth > 0) {
      resolveBounds(image);
      setLoadState("ready");
      applyFit();
    } else if (image?.complete) setLoadState("failed");
    else setLoadState("loading");
  }, [props.renderUrl, props.alt, props.renderBounds]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => applyFit());
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const sync = () => {
      const node = rootRef.current;
      const active = Boolean(node && fullscreenElement() === node);
      if (active) {
        if (!fullscreenRef.current) {
          void exitNativeFullscreen();
          return;
        }
        nativeFullscreen.current = true;
        setFullscreenState(true);
        return;
      }
      if (nativeFullscreen.current) {
        nativeFullscreen.current = false;
        setFullscreenState(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !fullscreenRef.current) return;
      event.preventDefault();
      void exitFullscreen();
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = viewRef.current;
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      commit({ ...current, scale: clamp(current.scale * factor, MIN_SCALE, MAX_SCALE) });
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length > 0) event.preventDefault();
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    node.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("touchmove", onTouchMove);
    };
  }, []);

  function onPointerDown(event: PointerEvent) {
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const points = [...pointers.current.values()];
      const a = points[0];
      const b = points[1];
      if (a && b) pinch.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: viewRef.current.scale };
    }
  }

  function onPointerMove(event: PointerEvent) {
    if (!pointers.current.has(event.pointerId)) return;
    const previous = pointers.current.get(event.pointerId)!;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const current = viewRef.current;
    if (pointers.current.size >= 2 && pinch.current) {
      const points = [...pointers.current.values()];
      const a = points[0];
      const b = points[1];
      if (a && b) {
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch.current.distance > 0) {
          commit({ ...current, scale: clamp(pinch.current.scale * (distance / pinch.current.distance), MIN_SCALE, MAX_SCALE) });
        }
      }
      return;
    }
    commit({ ...current, x: current.x + (event.clientX - previous.x), y: current.y + (event.clientY - previous.y) });
  }

  function onPointerUp(event: PointerEvent) {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  }

  function onStageKey(event: KeyboardEvent) {
    const current = viewRef.current;
    if (event.key === "ArrowLeft") commit({ ...current, x: current.x - PAN_STEP });
    else if (event.key === "ArrowRight") commit({ ...current, x: current.x + PAN_STEP });
    else if (event.key === "ArrowUp") commit({ ...current, y: current.y - PAN_STEP });
    else if (event.key === "ArrowDown") commit({ ...current, y: current.y + PAN_STEP });
    else if (event.key === "+" || event.key === "=") zoomBy(ZOOM_STEP);
    else if (event.key === "-" || event.key === "_") zoomBy(1 / ZOOM_STEP);
    else return;
    event.preventDefault();
  }

  async function exitNativeFullscreen() {
    const doc = document as Document & { webkitExitFullscreen?: () => void };
    if (!fullscreenElement()) return;
    if (document.exitFullscreen) await document.exitFullscreen().catch(() => undefined);
    else doc.webkitExitFullscreen?.();
  }

  async function exitFullscreen() {
    fullscreenGen.current += 1;
    nativeFullscreen.current = false;
    setFullscreenState(false);
    await exitNativeFullscreen();
  }

  async function toggleFullscreen() {
    const node = rootRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void | Promise<void> }) | null;
    if (!node) return;
    if (fullscreenRef.current) {
      await exitFullscreen();
      return;
    }
    const gen = ++fullscreenGen.current;
    setFullscreenState(true);
    const request = node.requestFullscreen?.bind(node) ?? node.webkitRequestFullscreen?.bind(node);
    if (!request) {
      nativeFullscreen.current = false;
      return;
    }
    try {
      await request();
      if (gen !== fullscreenGen.current) {
        if (fullscreenElement() === node) await exitNativeFullscreen();
        return;
      }
      nativeFullscreen.current = fullscreenElement() === node;
    } catch {
      if (gen !== fullscreenGen.current) return;
      nativeFullscreen.current = false;
      setFullscreenState(true);
    }
  }

  const showImage = Boolean(props.renderUrl) && loadState !== "failed";

  return (
    <div
      ref={rootRef}
      class={`character-viewer${fullscreen ? " is-fullscreen" : ""}`}
      data-viewer-mode="fallback"
      data-scale={view.scale.toFixed(2)}
      data-rotation={String(view.rotation)}
      data-pan-x={String(Math.round(view.x))}
      data-pan-y={String(Math.round(view.y))}
      data-load-state={loadState}
      data-character-height={fit ? String(Math.round(fit.boundsHeight)) : ""}
      data-bounds-x={bounds ? String(bounds.x) : ""}
      data-bounds-y={bounds ? String(bounds.y) : ""}
      data-bounds-w={bounds ? String(bounds.width) : ""}
      data-bounds-h={bounds ? String(bounds.height) : ""}
      aria-label={props.label}
    >
      {fullscreen ? <button type="button" class="character-fullscreen-close" onClick={() => void exitFullscreen()}>Close fullscreen</button> : null}
      <div
        ref={stageRef}
        class="character-stage"
        tabIndex={0}
        role="application"
        aria-label={props.alt}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onStageKey}
      >
        {loadState !== "ready" ? (
          <div class="character-placeholder" aria-hidden={loadState === "loading" ? "true" : undefined}>
            <svg viewBox="0 0 180 320" role="img" aria-label={props.alt}>
              <ellipse cx="90" cy="48" rx="22" ry="26" fill="#2a241c" />
              <path d="M58 86c8-16 56-16 64 0l14 70c2 10-6 18-16 16l-8 78c-1 10-10 16-20 16h-4c-10 0-19-6-20-16l-8-78c-10 2-18-6-16-16z" fill="#2a241c" />
            </svg>
            {loadState === "loading" ? <p class="character-status">Loading character</p> : <p class="character-status">Character image unavailable</p>}
          </div>
        ) : null}
        {showImage ? (
          <img
            ref={imageRef}
            class="character-fallback"
            alt={props.alt}
            src={props.renderUrl ?? undefined}
            crossOrigin="anonymous"
            draggable={false}
            style={{
              width: fit ? `${fit.imageWidth}px` : "100%",
              height: fit ? `${fit.imageHeight}px` : "100%",
              left: fit ? `${fit.left}px` : "0px",
              top: fit ? `${fit.top}px` : "0px",
              transformOrigin: fit ? `${fit.originX}px ${fit.originY}px` : "center center",
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale}) rotate(${view.rotation}deg)`,
              opacity: loadState === "ready" && fit ? 1 : 0,
            }}
            onLoad={(event) => {
              const image = event.currentTarget as HTMLImageElement;
              resolveBounds(image);
              setLoadState("ready");
              applyFit();
            }}
            onError={() => setLoadState("failed")}
          />
        ) : null}
      </div>
      <div class="character-controls">
        <button type="button" onClick={() => zoomBy(ZOOM_STEP)}>Zoom in</button>
        <button type="button" onClick={() => zoomBy(1 / ZOOM_STEP)}>Zoom out</button>
        <button type="button" onClick={() => commit({ ...viewRef.current, rotation: viewRef.current.rotation - 15 })}>Rotate left</button>
        <button type="button" onClick={() => commit({ ...viewRef.current, rotation: viewRef.current.rotation + 15 })}>Rotate right</button>
        <button type="button" onClick={resetView}>Reset view</button>
        <button type="button" onClick={() => void toggleFullscreen()}>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>
      </div>
    </div>
  );
}
