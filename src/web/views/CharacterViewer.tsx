import { useEffect, useRef, useState } from "preact/hooks";
import { zamGender } from "../../shared/model-ids";
import { assetUrl } from "../asset";

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const RENDER_CONTENT = { width: 0.18, height: 0.561 };

interface ViewState {
  scale: number;
  x: number;
  y: number;
  rotation: number;
}

const RESET: ViewState = { scale: 1, x: 0, y: 0, rotation: 0 };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function webglAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl") || canvas.getContext("experimental-webgl"));
  } catch {
    return false;
  }
}

export function CharacterViewer(props: { renderUrl: string | null; label: string; raceId?: number | null; genderId?: number | null; gender?: string }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<ViewState>(RESET);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; scale: number } | null>(null);
  const [view, setView] = useState<ViewState>(RESET);
  const [failed, setFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [mode, setMode] = useState<"fallback" | "model">("fallback");
  const [fitScale, setFitScale] = useState(1);
  const src = !failed && props.renderUrl ? props.renderUrl : assetUrl("icons/silhouette.svg");

  function updateFitScale() {
    const stage = stageRef.current;
    const image = stage?.querySelector("img");
    if (!stage || !image || failed || !props.renderUrl || !image.naturalWidth || !image.naturalHeight) {
      setFitScale(1);
      return;
    }
    const contain = Math.min(stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight);
    const contentWidth = image.naturalWidth * RENDER_CONTENT.width * contain;
    const contentHeight = image.naturalHeight * RENDER_CONTENT.height * contain;
    if (contentWidth <= 0 || contentHeight <= 0) {
      setFitScale(1);
      return;
    }
    const next = Math.min((stage.clientWidth * 0.92) / contentWidth, (stage.clientHeight * 0.92) / contentHeight);
    setFitScale(Number.isFinite(next) && next > 1 ? next : 1);
  }

  function commit(next: ViewState) {
    viewRef.current = next;
    setView(next);
  }

  function resetView() {
    commit(RESET);
  }

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    let cancelled = false;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void tryModelViewer(stageRef.current, props.raceId ?? null, props.genderId ?? null, props.gender ?? "").then((ready) => {
        if (!cancelled && ready) setMode("model");
      });
    }, { rootMargin: "120px" });
    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [props.renderUrl, props.raceId, props.genderId, props.gender]);

  useEffect(() => {
    updateFitScale();
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => updateFitScale());
    observer.observe(stage);
    return () => observer.disconnect();
  }, [failed, props.renderUrl, src]);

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

  async function toggleFullscreen() {
    const node = rootRef.current;
    if (!node) return;
    if (document.fullscreenElement === node) {
      await document.exitFullscreen().catch(() => undefined);
      setFullscreen(false);
      return;
    }
    if (node.requestFullscreen) {
      try {
        await node.requestFullscreen();
        setFullscreen(true);
        return;
      } catch {
        // iPhone Safari uses the in-page fullscreen fallback
      }
    }
    setFullscreen((value) => !value);
  }

  return (
    <div
      ref={rootRef}
      class={`character-viewer${fullscreen ? " is-fullscreen" : ""}`}
      data-viewer-mode={mode}
      data-scale={view.scale.toFixed(2)}
      data-rotation={String(view.rotation)}
      aria-label={props.label}
    >
      <div
        ref={stageRef}
        class="character-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <img
          class="character-fallback"
          alt=""
          src={src}
          draggable={false}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${fitScale * view.scale}) rotate(${view.rotation}deg)` }}
          onLoad={() => updateFitScale()}
          onError={() => setFailed(true)}
        />
      </div>
      <div class="character-controls">
        <button type="button" onClick={() => commit({ ...viewRef.current, rotation: viewRef.current.rotation - 15 })}>Rotate left</button>
        <button type="button" onClick={() => commit({ ...viewRef.current, rotation: viewRef.current.rotation + 15 })}>Rotate right</button>
        <button type="button" onClick={resetView}>Reset view</button>
        <button type="button" onClick={() => void toggleFullscreen()}>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>
      </div>
    </div>
  );
}

async function tryModelViewer(stage: HTMLDivElement | null, raceId: number | null, genderId: number | null, gender: string): Promise<boolean> {
  if (!stage || !webglAvailable() || !raceId) return false;
  const zam = zamGender(genderId, gender);
  if (zam == null) return false;
  const modelId = raceId * 2 - 1 + zam;
  try {
    const meta = await fetch(`https://wow.zamimg.com/modelviewer/classic/meta/character/${modelId}.json`, { mode: "cors" });
    if (!meta.ok) return false;
    await loadScript("https://code.jquery.com/jquery-3.5.1.min.js");
    await loadScript("https://wow.zamimg.com/modelviewer/classic/viewer/viewer.min.js");
    const Viewer = (window as unknown as { ZamModelViewer?: new (options: Record<string, unknown>) => { destroy?: () => void } }).ZamModelViewer;
    if (!Viewer) return false;
    const host = document.createElement("div");
    host.className = "character-model";
    stage.appendChild(host);
    const viewer = new Viewer({
      type: 2,
      contentPath: "https://wow.zamimg.com/modelviewer/classic/",
      container: host,
      aspect: 0.75,
      hd: false,
    });
    const canvas = await waitForCanvas(host, 2500);
    if (!canvas) {
      viewer.destroy?.();
      host.remove();
      return false;
    }
    return true;
  } catch {
    stage.querySelector(".character-model")?.remove();
    return false;
  }
}

function waitForCanvas(host: HTMLElement, timeoutMs: number): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const canvas = host.querySelector("canvas");
      if (canvas) {
        resolve(canvas);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        resolve(null);
        return;
      }
      window.setTimeout(tick, 100);
    };
    tick();
  });
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("script failed"));
    document.body.appendChild(script);
  });
}
