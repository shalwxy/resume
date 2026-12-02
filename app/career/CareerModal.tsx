"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DiagramEntry, Lang } from "@/lib/career/markdown";

const MERMAID_CDN = "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js";

const STRINGS: Record<Lang, { close: string; legend: string }> = {
  ko: {
    close: "닫기",
    legend: "<i></i>강조된 상자가 제가 설계·구현한 부분입니다. 내부 식별자는 생략했습니다.",
  },
  en: {
    close: "Close",
    legend: "<i></i>Highlighted boxes are the parts I designed and built. Internal identifiers are omitted.",
  },
};

const MIN_SCALE = 0.3;
const MAX_SCALE = 6;
const WHEEL_ZOOM_SENSITIVITY = 0.0015;

type MermaidLib = {
  initialize: (opts: Record<string, unknown>) => void;
  render: (id: string, text: string) => Promise<{ svg: string; bindFunctions?: (el: Element) => void }>;
};

declare global {
  interface Window {
    mermaid?: MermaidLib;
  }
}

export default function CareerModal({ diagrams, lang }: { diagrams: DiagramEntry[]; lang: Lang }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [bodyHtml, setBodyHtml] = useState("");
  const [openToken, setOpenToken] = useState(0);
  const cache = useRef<Record<string, string>>({});
  const lib = useRef<Promise<MermaidLib> | null>(null);
  const byId = useRef<Map<string, DiagramEntry>>(new Map(diagrams.map((d) => [d.id, d])));
  const bdRef = useRef<HTMLDivElement>(null);
  const mmRef = useRef<HTMLDivElement>(null);
  const scale = useRef(1);
  const strings = STRINGS[lang];

  function resetZoom() {
    scale.current = 1;
    if (mmRef.current) mmRef.current.style.transform = "";
    if (bdRef.current) {
      bdRef.current.scrollLeft = 0;
      bdRef.current.scrollTop = 0;
    }
  }

  // 커서(또는 두 손가락의 중간점)가 가리키는 지점을 화면상에서 고정한 채로 확대/축소한다.
  // mm의 transform-origin이 (0,0)이라 scale만 바꿔도 mm의 좌상단 좌표는 그대로이므로,
  // 그 지점의 콘텐츠 좌표(contentX/Y)만 구해두면 scrollLeft/Top에 차이분만 더해주면 된다.
  function zoomAt(targetScale: number, clientX: number, clientY: number) {
    const bd = bdRef.current;
    const mm = mmRef.current;
    if (!bd || !mm) return;
    const oldScale = scale.current;
    const newScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, targetScale));
    if (newScale === oldScale) return;
    const mmRect = mm.getBoundingClientRect();
    const contentX = (clientX - mmRect.left) / oldScale;
    const contentY = (clientY - mmRect.top) / oldScale;
    scale.current = newScale;
    mm.style.transform = `scale(${newScale})`;
    bd.scrollLeft += contentX * (newScale - oldScale);
    bd.scrollTop += contentY * (newScale - oldScale);
  }

  // 도식을 처음 띄울 때, 뷰포트 중앙을 기준점으로 삼아 zoomAt을 한 번 호출해
  // 도식 원본 크기와 무관하게 창을 가득 채우도록(작으면 확대, 크면 축소) 맞춘다.
  useLayoutEffect(() => {
    if (!open) return;
    const bd = bdRef.current;
    const mm = mmRef.current;
    if (!bd || !mm) return;
    if (!mm.querySelector("svg")) return;
    const mmRect = mm.getBoundingClientRect();
    if (!mmRect.width || !mmRect.height) return;
    const cs = getComputedStyle(bd);
    const availW = bd.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const availH = bd.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const fit = Math.min(availW / mmRect.width, availH / mmRect.height);
    const bdRect = bd.getBoundingClientRect();
    zoomAt(fit, bdRect.left + bdRect.width / 2, bdRect.top + bdRect.height / 2);
  }, [bodyHtml, openToken, open]);

  function loadMermaid(dark: boolean): Promise<MermaidLib> {
    if (lib.current) return lib.current;
    lib.current = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = MERMAID_CDN;
      s.onload = () => {
        window.mermaid!.initialize({
          startOnLoad: false,
          theme: dark ? "dark" : "neutral",
          securityLevel: "strict",
          fontFamily: "inherit",
          flowchart: { htmlLabels: true, curve: "basis", padding: 12, nodeSpacing: 34, rankSpacing: 44 },
          sequence: { useMaxWidth: true, mirrorActors: false, wrap: true },
        });
        resolve(window.mermaid!);
      };
      s.onerror = () => reject(new Error("mermaid load failed"));
      document.head.appendChild(s);
    });
    return lib.current;
  }

  // 일부 sequenceDiagram이 강조 박스 배경을 `rgb(219,234,254)`(밝은 파스텔 블루)로
  // 하드코딩해 둬서, 다크 테마의 밝은 글씨(messageText 등)가 그 위에서 거의 안 보였다.
  // 박스 안 참가자 헤더는 자체 배경(.actor)이 있어 원래도 문제없었던 반면, 박스 라벨과
  // 그 위를 지나는 화살표 텍스트는 테마 기본 색(밝은 회색)을 그대로 쓰기 때문에, 다크
  // 모드에서는 박스 배경 자체를 어두운 색으로 바꿔서 그 밝은 글씨가 받쳐지도록 한다.
  function adaptForTheme(source: string, dark: boolean): string {
    if (!dark) return source;
    return source.replace(/rgb\(219,\s*234,\s*254\)/g, "rgb(30,41,59)");
  }

  function openDiagram(id: string) {
    const d = byId.current.get(id);
    if (!d) return;
    setTitle(d.title);
    resetZoom();
    setOpen(true);
    setOpenToken((t) => t + 1);
    document.body.classList.add("lock");
    if (cache.current[id]) {
      setBodyHtml(cache.current[id]);
      return;
    }
    setBodyHtml('<p style="color:var(--muted)">…</p>');
    const dark = window.matchMedia?.("(prefers-color-scheme:dark)").matches ?? false;
    loadMermaid(dark)
      .then((m) => m.render(`dg-svg-${id}`, adaptForTheme(d.source.trim(), dark)))
      .then((r) => {
        cache.current[id] = r.svg;
        setBodyHtml(r.svg);
      })
      .catch((e: Error) => {
        setBodyHtml(`<p class="err">${String(e.message || e).replace(/</g, "&lt;")}</p>`);
      });
  }

  function close() {
    setOpen(false);
    document.body.classList.remove("lock");
  }

  useEffect(() => {
    function onClick(e: MouseEvent) {
      const target = e.target as HTMLElement;
      const a = target.closest?.("a.dg") as HTMLElement | null;
      if (a) {
        e.preventDefault();
        openDiagram(a.getAttribute("data-dg") ?? "");
      }
    }
    function onKeydown(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeydown);
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (location.hash.indexOf("#dg:") === 0) {
      timer = setTimeout(() => openDiagram(location.hash.slice(4)), 0);
    }

    const bd = bdRef.current;
    function onWheel(e: WheelEvent) {
      e.preventDefault();
      zoomAt(scale.current * Math.exp(-e.deltaY * WHEEL_ZOOM_SENSITIVITY), e.clientX, e.clientY);
    }
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    function touchDist(t0: Touch, t1: Touch) {
      return Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
    }
    function onTouchStart(e: TouchEvent) {
      if (e.touches.length === 2) {
        pinchStartDist = touchDist(e.touches[0], e.touches[1]);
        pinchStartScale = scale.current;
      }
    }
    function onTouchMove(e: TouchEvent) {
      if (e.touches.length === 2 && pinchStartDist > 0) {
        e.preventDefault();
        const [t0, t1] = [e.touches[0], e.touches[1]];
        const dist = touchDist(t0, t1);
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        zoomAt(pinchStartScale * (dist / pinchStartDist), midX, midY);
      }
    }
    function onTouchEnd(e: TouchEvent) {
      if (e.touches.length < 2) pinchStartDist = 0;
    }
    // Safari는 핀치를 touchmove가 아니라 비표준 gesture* 이벤트로도 올리고,
    // 거기서 preventDefault하지 않으면 touch-action과 무관하게 페이지 자체를 확대해버린다.
    function onGesture(e: Event) {
      e.preventDefault();
    }
    // 데스크톱에서는 휠을 줌으로 쓰는 대신, 마우스 드래그로 캔버스를 이동(팬)한다.
    // 모바일 한 손가락 드래그는 touchmove에서 preventDefault하지 않으므로 overflow:auto의
    // 네이티브 스크롤이 그대로 처리한다(별도 구현 불필요).
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragStartScrollLeft = 0;
    let dragStartScrollTop = 0;
    function onMouseDown(e: MouseEvent) {
      if (e.button !== 0 || !bd) return;
      dragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragStartScrollLeft = bd.scrollLeft;
      dragStartScrollTop = bd.scrollTop;
      bd.classList.add("dragging");
      e.preventDefault();
    }
    function onMouseMove(e: MouseEvent) {
      if (!dragging || !bd) return;
      bd.scrollLeft = dragStartScrollLeft - (e.clientX - dragStartX);
      bd.scrollTop = dragStartScrollTop - (e.clientY - dragStartY);
    }
    function onMouseUp() {
      if (!dragging || !bd) return;
      dragging = false;
      bd.classList.remove("dragging");
    }
    bd?.addEventListener("wheel", onWheel, { passive: false });
    bd?.addEventListener("touchstart", onTouchStart, { passive: true });
    bd?.addEventListener("touchmove", onTouchMove, { passive: false });
    bd?.addEventListener("touchend", onTouchEnd, { passive: true });
    bd?.addEventListener("gesturestart", onGesture, { passive: false });
    bd?.addEventListener("gesturechange", onGesture, { passive: false });
    bd?.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);

    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKeydown);
      bd?.removeEventListener("wheel", onWheel);
      bd?.removeEventListener("touchstart", onTouchStart);
      bd?.removeEventListener("touchmove", onTouchMove);
      bd?.removeEventListener("touchend", onTouchEnd);
      bd?.removeEventListener("gesturestart", onGesture);
      bd?.removeEventListener("gesturechange", onGesture);
      bd?.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (diagrams.length === 0) return null;

  return (
    <div
      className={`modal${open ? " open" : ""}`}
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="box">
        <div className="hd">
          <h3>{title}</h3>
          <button className="close" type="button" onClick={close}>
            {strings.close} ✕
          </button>
        </div>
        <div className="bd" ref={bdRef}>
          <div className="mm" ref={mmRef} dangerouslySetInnerHTML={{ __html: bodyHtml }} />
        </div>
        <p className="legend" dangerouslySetInnerHTML={{ __html: strings.legend }} />
      </div>
    </div>
  );
}
