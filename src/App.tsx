
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Camera,
  CameraOff,
  Hand,
  MousePointer2,
  Scan,
  ShieldCheck,
  Sparkles,
  Zap,
  Fingerprint,
  MoveVertical,
  MousePointerClick,
  Target,
  RotateCcw,
  CheckCircle2,
} from "lucide-react";

import { useHandTracking } from "./hooks/useHandTracking";

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const TARGET_POSITIONS = [
  { top: "7%", left: "7%", label: "TOP LEFT" },
  { top: "7%", right: "7%", label: "TOP RIGHT" },
  { bottom: "7%", right: "7%", label: "BOTTOM RIGHT" },
  { bottom: "7%", left: "7%", label: "BOTTOM LEFT" },
];

function App() {
  const {
    videoRef,
    tracking,
    cameraActive,
    loading,
    error,
    startCamera,
    stopCamera,
    startCalibration,
    captureCalibrationPoint,
    resetCalibration,
    calibrationStep,
    calibrationComplete,
    cursorSensitivity,
    setCursorSensitivity,
  } = useHandTracking();

  const cursorRef = useRef<HTMLDivElement>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const dragElementRef = useRef<HTMLElement | null>(null);

  const dragOriginRef = useRef<{
    x: number;
    y: number;
    baseX: number;
    baseY: number;
  } | null>(null);

  const dragOriginalStylesRef = useRef<{
    zIndex: string;
    boxShadow: string;
    cursor: string;
    willChange: string;
  } | null>(null);

  const [clickCount, setClickCount] = useState(0);
  const [scrollCount, setScrollCount] = useState(0);
  const [dragCount, setDragCount] = useState(0);
  const [dragStatus, setDragStatus] = useState("Ready to drag");
  const [isDragging, setIsDragging] = useState(false);
  const [clickFeedback, setClickFeedback] = useState(false);
  const [calibrationMessage, setCalibrationMessage] = useState("");

  // Global cursor positioning
  useEffect(() => {
    const cursor = cursorRef.current;

    if (!cursor) return;

    if (
      !cameraActive ||
      !tracking.cursor ||
      tracking.isPaused ||
      calibrationStep > 0
    ) {
      cursor.style.display = "none";
      return;
    }

    const x = Math.max(0, Math.min(1, tracking.cursor.x));
    const y = Math.max(0, Math.min(1, tracking.cursor.y));

    cursor.style.display = "block";
    cursor.style.left = `${x * window.innerWidth}px`;
    cursor.style.top = `${y * window.innerHeight}px`;

    cursor.classList.toggle(
      "cursor-pinching",
      tracking.isPinching
    );
  }, [
    cameraActive,
    tracking.cursor,
    tracking.isPinching,
    tracking.isPaused,
    calibrationStep,
  ]);

  // Pinch-to-click and scrolling
  useEffect(() => {
    const handleGestureClick = (event: Event) => {
      const detail = (
        event as CustomEvent<{ x: number; y: number }>
      ).detail;

      if (!detail || !cameraActive || !calibrationComplete) return;

      const x = Math.max(
        0,
        Math.min(window.innerWidth - 1, detail.x * window.innerWidth)
      );

      const y = Math.max(
        0,
        Math.min(window.innerHeight - 1, detail.y * window.innerHeight)
      );

      const target = document.elementFromPoint(x, y);

      const interactive = target?.closest(
        'button, a, input, select, textarea, [role="button"], [data-gesture-click]'
      ) as HTMLElement | null;

      if (
        !interactive ||
        interactive.hasAttribute("disabled") ||
        interactive.getAttribute("aria-disabled") === "true"
      ) {
        return;
      }

      interactive.click();

      setClickCount(count => count + 1);
      setClickFeedback(true);

      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }

      feedbackTimerRef.current = window.setTimeout(() => {
        setClickFeedback(false);
      }, 250);
    };

    const handleGestureScroll = (event: Event) => {
      const detail = (
        event as CustomEvent<{ deltaY: number }>
      ).detail;

      if (!detail || !cameraActive) return;

      window.scrollBy({
        top: detail.deltaY,
        behavior: "auto",
      });

      setScrollCount(count => count + 1);
    };

    window.addEventListener("gesture-click", handleGestureClick);
    window.addEventListener("gesture-scroll", handleGestureScroll);

    return () => {
      window.removeEventListener("gesture-click", handleGestureClick);
      window.removeEventListener("gesture-scroll", handleGestureScroll);

      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, [cameraActive, calibrationComplete]);

  // Gesture-based webpage dragging
  // Only elements marked with data-gesture-draggable can be moved.
  useEffect(() => {
    const getPoint = (detail: { x: number; y: number }) => ({
      x: Math.max(
        0,
        Math.min(window.innerWidth - 1, detail.x * window.innerWidth)
      ),
      y: Math.max(
        0,
        Math.min(window.innerHeight - 1, detail.y * window.innerHeight)
      ),
    });

    const finishDrag = () => {
      const element = dragElementRef.current;
      const original = dragOriginalStylesRef.current;

      if (element && original) {
        element.style.zIndex = original.zIndex;
        element.style.boxShadow = original.boxShadow;
        element.style.cursor = original.cursor;
        element.style.willChange = original.willChange;
        element.classList.remove("gesture-dragging");
      }

      if (element) {
        setDragCount(count => count + 1);
        setDragStatus("Object released");
      }

      dragElementRef.current = null;
      dragOriginRef.current = null;
      dragOriginalStylesRef.current = null;

      setIsDragging(false);
    };

    const handleDragStart = (event: Event) => {
      if (
        !cameraActive ||
        !calibrationComplete ||
        dragElementRef.current
      ) {
        return;
      }

      const detail = (
        event as CustomEvent<{ x: number; y: number }>
      ).detail;

      if (!detail) return;

      const point = getPoint(detail);
      const hit = document.elementFromPoint(point.x, point.y);

      const draggable = hit?.closest(
        "[data-gesture-draggable]"
      ) as HTMLElement | null;

      if (!draggable) {
        setDragStatus(
          "Move the cursor over a draggable tile, then pinch and hold"
        );
        return;
      }

      const currentTranslate = getComputedStyle(draggable).translate;

      let baseX = 0;
      let baseY = 0;

      if (currentTranslate && currentTranslate !== "none") {
        const values = currentTranslate.split(" ");
        baseX = Number.parseFloat(values[0]) || 0;
        baseY = Number.parseFloat(values[1]) || 0;
      }

      dragElementRef.current = draggable;

      dragOriginRef.current = {
        x: point.x,
        y: point.y,
        baseX,
        baseY,
      };

      dragOriginalStylesRef.current = {
        zIndex: draggable.style.zIndex,
        boxShadow: draggable.style.boxShadow,
        cursor: draggable.style.cursor,
        willChange: draggable.style.willChange,
      };

      draggable.style.zIndex = "50";
      draggable.style.willChange = "translate";
      draggable.style.cursor = "grabbing";
      draggable.style.boxShadow = "0 18px 50px rgba(0,0,0,.35)";
      draggable.classList.add("gesture-dragging");

      setIsDragging(true);
      setDragStatus(
        "Dragging " + (draggable.dataset.gestureName || "object")
      );
    };

    const handleDragMove = (event: Event) => {
      const element = dragElementRef.current;
      const origin = dragOriginRef.current;

      const detail = (
        event as CustomEvent<{ x: number; y: number }>
      ).detail;

      if (!element || !origin || !detail || !cameraActive) return;

      const point = getPoint(detail);
      const dx = point.x - origin.x;
      const dy = point.y - origin.y;

      element.style.translate =
        `${origin.baseX + dx}px ${origin.baseY + dy}px`;
    };

    const handleDragEnd = () => {
      finishDrag();
    };

    window.addEventListener("gesture-drag-start", handleDragStart);
    window.addEventListener("gesture-drag-move", handleDragMove);
    window.addEventListener("gesture-drag-end", handleDragEnd);

    return () => {
      window.removeEventListener("gesture-drag-start", handleDragStart);
      window.removeEventListener("gesture-drag-move", handleDragMove);
      window.removeEventListener("gesture-drag-end", handleDragEnd);

      finishDrag();
    };
  }, [cameraActive, calibrationComplete]);

  // Capture calibration point
  const handleCapture = () => {
    const success = captureCalibrationPoint();

    if (!success) {
      setCalibrationMessage(
        "Hand not detected. Position your index finger and try again."
      );
      return;
    }

    setCalibrationMessage("Calibration point captured.");

    window.setTimeout(() => {
      setCalibrationMessage("");
    }, 1500);
  };

  const handleStartCalibration = () => {
    if (!cameraActive) {
      setCalibrationMessage("Start your camera first.");
      return;
    }

    if (!tracking.cursor) {
      setCalibrationMessage("Show your hand to the camera first.");
      return;
    }

    startCalibration();
    setCalibrationMessage("");
  };

  const handleResetCalibration = () => {
    resetCalibration();
    setCalibrationMessage("Calibration reset.");
  };

  const gestureStatus = !cameraActive
    ? "System standby"
    : tracking.isPaused
      ? "Pause gesture detected"
      : isDragging
        ? "Dragging webpage object"
        : tracking.isPinching
          ? "Pinch detected"
          : tracking.isScrolling
            ? "Scrolling gesture"
            : tracking.cursor
              ? "Hand tracking active"
              : "Searching for hand";

  const calibrationLabels = [
    "Position your finger at TOP LEFT",
    "Position your finger at TOP RIGHT",
    "Position your finger at BOTTOM RIGHT",
    "Position your finger at BOTTOM LEFT",
  ];

  return (
    <main className="app">

      {/* Global air cursor */}
      <div
        ref={cursorRef}
        className="global-air-cursor"
        aria-hidden="true"
      >
        <span />
      </div>

      {clickFeedback && (
        <div className="click-feedback">
          <MousePointerClick size={17} />
          CLICK
        </div>
      )}

      {/* Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <Scan size={24} />
          </div>

          <div>
            <h2>GestureOS</h2>
            <span>SPATIAL INTERFACE</span>
          </div>
        </div>

        <div className="nav-label">WORKSPACE</div>

        <div className="nav-item active">
          <Activity size={18} />
          Dashboard
        </div>

        <div className="nav-item">
          <Hand size={18} />
          Hand Tracking
        </div>

        <div className="nav-item">
          <MousePointer2 size={18} />
          Air Controls
        </div>

        <div className="sidebar-bottom">
          <ShieldCheck size={20} />
          <div>
            <strong>Privacy protected</strong>
            <small>Local camera processing</small>
          </div>
        </div>
      </aside>

      {/* Main dashboard */}
      <section className="main-content">
        <header className="topbar">
          <div>
            <span className="eyebrow">
              SPATIAL COMPUTING / OVERVIEW
            </span>
            <h1>Gesture Dashboard</h1>
          </div>

          <div className="top-status">
            <span className="status-dot" />
            {cameraActive ? "SYSTEM ACTIVE" : "SYSTEM STANDBY"}
          </div>
        </header>

        {/* Welcome banner */}
        <section className="welcome">
          <div>
            <span className="welcome-tag">
              <Sparkles size={15} />
              THE FUTURE IS TOUCHLESS
            </span>

            <h2>Control your world.</h2>

            <p>
              Interact with your digital environment using
              natural hand movements.
            </p>
          </div>

          <div className="welcome-icon">
            <Hand size={80} strokeWidth={1} />
          </div>
        </section>

        <div className="section-heading">
          <div>
            <h2>Live environment</h2>
            <p>Real-time computer vision workspace</p>
          </div>

          <span className="live-label">● LIVE</span>
        </div>

        <div className="workspace">
          {/* Camera panel */}
          <div className="camera-card">
            <div className="camera-header">
              <span>
                <Camera size={16} />
                CAMERA FEED
              </span>

              <span>
                {cameraActive ? "CONNECTED" : "DISCONNECTED"}
              </span>
            </div>

            <div className="video-container">
              <video
                ref={videoRef}
                className="camera-video"
                autoPlay
                playsInline
                muted
              />

              {/* Hand skeleton */}
              {cameraActive && tracking.landmarks.length > 0 && (
                <svg
                  className="hand-skeleton"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  {HAND_CONNECTIONS.map(([start, end], index) => {
                    const a = tracking.landmarks[start];
                    const b = tracking.landmarks[end];

                    return (
                      <line
                        key={index}
                        x1={(1 - a.x) * 100}
                        y1={a.y * 100}
                        x2={(1 - b.x) * 100}
                        y2={b.y * 100}
                      />
                    );
                  })}

                  {tracking.landmarks.map((point, index) => (
                    <circle
                      key={index}
                      cx={(1 - point.x) * 100}
                      cy={point.y * 100}
                      r="0.9"
                    />
                  ))}
                </svg>
              )}

              {/* Camera placeholder */}
              {!cameraActive && (
                <div className="camera-placeholder">
                  <CameraOff size={40} />
                  <h3>Camera inactive</h3>
                  <p>Start your camera to begin tracking.</p>
                </div>
              )}

              <div className="video-overlay-label">
                {tracking.landmarks.length > 0
                  ? "HAND DETECTED"
                  : cameraActive
                    ? "SEARCHING FOR HAND..."
                    : "AWAITING INPUT"}
              </div>

              {/* Four-corner calibration overlay */}
              {calibrationStep > 0 && (
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 10,
                    pointerEvents: "none",
                  }}
                >
                  {TARGET_POSITIONS.map((position, index) => {
                    const active = calibrationStep === index + 1;
                    const completed = calibrationStep > index + 1;

                    return (
                      <div
                        key={index}
                        style={{
                          position: "absolute",
                          ...position,
                          transform: "translate(-50%, -50%)",
                          display: "flex",
                          alignItems: "center",
                          flexDirection: "column",
                          gap: 5,
                        }}
                      >
                        <div
                          style={{
                            width: active ? 42 : 26,
                            height: active ? 42 : 26,
                            borderRadius: "50%",
                            border: active
                              ? "3px solid #85f5d0"
                              : "2px solid #a9b8d0",
                            background: active
                              ? "#85f5d044"
                              : completed
                                ? "#85f5d033"
                                : "#151d32aa",
                            display: "grid",
                            placeItems: "center",
                            color: "#fff",
                            boxShadow: active
                              ? "0 0 25px #85f5d099"
                              : "none",
                          }}
                        >
                          {completed ? (
                            <CheckCircle2 size={17} />
                          ) : (
                            <Target size={active ? 21 : 13} />
                          )}
                        </div>

                        <span
                          style={{
                            color: "#fff",
                            fontSize: 9,
                            letterSpacing: 1,
                            background: "#080d19bb",
                            padding: "5px 7px",
                            borderRadius: 5,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {position.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="camera-footer">
              <span>
                {cameraActive
                  ? "● Camera online"
                  : "● Camera offline"}
              </span>

              {!cameraActive ? (
                <button
                  className="primary-button"
                  onClick={startCamera}
                  disabled={loading}
                >
                  <Camera size={16} />
                  {loading ? "Initializing..." : "Start Camera"}
                </button>
              ) : (
                <button
                  className="stop-button"
                  onClick={stopCamera}
                >
                  <CameraOff size={16} />
                  Stop Camera
                </button>
              )}
            </div>
          </div>

          {/* Right dashboard */}
          <div className="right-column">
            <div className="metric-card">
              <span className="metric-title">HAND DETECTION</span>
              <div className="metric-value">
                {tracking.landmarks.length > 0 ? "01" : "00"}
                <Hand />
              </div>
              <small>Hand recognized</small>
            </div>

            <div className="metric-card">
              <span className="metric-title">FINGERS EXTENDED</span>
              <div className="metric-value">
                {tracking.fingersUp}
                <Fingerprint />
              </div>
              <small>Detected finger tips</small>
            </div>

            <div className="metric-card">
              <span className="metric-title">AIR CLICKS</span>
              <div className="metric-value">
                {clickCount.toString().padStart(2, "0")}
                <MousePointer2 />
              </div>
              <small>Successful webpage clicks</small>
            </div>

            <div className="metric-card">
              <span className="metric-title">AIR SCROLLS</span>
              <div className="metric-value">
                {scrollCount.toString().padStart(2, "0")}
                <MoveVertical />
              </div>
              <small>Scroll gestures detected</small>
            </div>

            {/* Gesture status */}
            <div className="gesture-card">
              <div className="gesture-heading">
                <Zap size={18} />
                GESTURE STATUS
              </div>

              <div className="gesture-indicator">
                <span className="active-dot" />
                {gestureStatus}
              </div>

              <p>
                {tracking.isPaused
                  ? "Open palm detected. Pause status active."
                  : isDragging
                    ? "Move your hand to move the selected tile."
                    : tracking.isScrolling
                      ? "Move two fingers up or down to scroll."
                      : tracking.isPinching
                        ? "Pinch detected. Hold to activate dragging."
                        : "Move your index finger to control the air cursor."}
              </p>
            </div>

            {/* Calibration panel */}
            <div className="settings-card">
              <h3>
                <Target
                  size={16}
                  style={{
                    verticalAlign: "middle",
                    marginRight: 7,
                  }}
                />
                SCREEN CALIBRATION
              </h3>

              <p>
                {calibrationComplete
                  ? "Your four screen corners have been calibrated."
                  : calibrationStep > 0
                    ? calibrationLabels[calibrationStep - 1]
                    : "Calibrate your hand movement for better cursor accuracy."}
              </p>

              {calibrationStep > 0 && (
                <>
                  <div
                    style={{
                      height: 5,
                      background: "#ffffff18",
                      borderRadius: 10,
                      overflow: "hidden",
                      margin: "14px 0",
                    }}
                  >
                    <div
                      style={{
                        height: "100%",
                        width: `${((calibrationStep - 1) / 4) * 100}%`,
                        background: "#85f5d0",
                        transition: "width .3s",
                      }}
                    />
                  </div>

                  <p>
                    Step {calibrationStep} of 4
                  </p>

                  <button
                    className="primary-button"
                    style={{
                      width: "100%",
                      justifyContent: "center",
                      marginTop: 12,
                      pointerEvents: "auto",
                    }}
                    onClick={handleCapture}
                    disabled={!tracking.cursor}
                  >
                    <Target size={16} />
                    Capture Corner
                  </button>
                </>
              )}

              {calibrationStep === 0 && (
                <button
                  className="primary-button"
                  style={{
                    width: "100%",
                    justifyContent: "center",
                    marginTop: 12,
                  }}
                  onClick={handleStartCalibration}
                  disabled={!cameraActive || !tracking.cursor}
                >
                  <Scan size={16} />
                  {calibrationComplete
                    ? "Recalibrate Screen"
                    : "Start Calibration"}
                </button>
              )}

              {calibrationComplete && calibrationStep === 0 && (
                <div
                  style={{
                    color: "#85f5d0",
                    fontSize: 11,
                    marginTop: 13,
                    display: "flex",
                    alignItems: "center",
                    gap: 7,
                  }}
                >
                  <CheckCircle2 size={16} />
                  Calibration completed
                </div>
              )}

              {calibrationComplete && (
                <button
                  onClick={handleResetCalibration}
                  style={{
                    width: "100%",
                    padding: 10,
                    marginTop: 12,
                    borderRadius: 9,
                    border: "1px solid #ffffff20",
                    background: "transparent",
                    color: "#aab7ce",
                    display: "flex",
                    justifyContent: "center",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 11,
                  }}
                >
                  <RotateCcw size={14} />
                  Reset Calibration
                </button>
              )}

              {calibrationMessage && (
                <p style={{ color: "#85f5d0" }}>
                  {calibrationMessage}
                </p>
              )}
            </div>

            {/* Cursor sensitivity settings */}
            <div className="settings-card">
              <h3>
                <MousePointer2
                  size={16}
                  style={{
                    verticalAlign: "middle",
                    marginRight: 7,
                  }}
                />
                CURSOR SETTINGS
              </h3>

              <p>
                Adjust how quickly the air cursor responds to your hand
                movements. Changes apply live while tracking.
              </p>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginTop: 16,
                  marginBottom: 10,
                }}
              >
                <label
                  htmlFor="cursor-sensitivity"
                  style={{ color: "#aab7ce", fontSize: 12 }}
                >
                  Cursor sensitivity
                </label>

                <strong style={{ color: "#85f5d0", fontSize: 13 }}>
                  {cursorSensitivity.toFixed(1)}x
                </strong>
              </div>

              <input
                id="cursor-sensitivity"
                type="range"
                min="0.5"
                max="2"
                step="0.1"
                value={cursorSensitivity}
                onChange={(event) =>
                  setCursorSensitivity(Number(event.target.value))
                }
                aria-label="Cursor sensitivity"
                style={{
                  width: "100%",
                  accentColor: "#85f5d0",
                  cursor: "pointer",
                }}
              />

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  color: "#8492aa",
                  fontSize: 10,
                  marginTop: 7,
                }}
              >
                <span>PRECISE · 0.5x</span>
                <span>FAST · 2.0x</span>
              </div>

              <button
                onClick={() => setCursorSensitivity(1)}
                style={{
                  width: "100%",
                  padding: 10,
                  marginTop: 14,
                  borderRadius: 9,
                  border: "1px solid #ffffff20",
                  background: "transparent",
                  color: "#aab7ce",
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 11,
                  cursor: "pointer",
                }}
              >
                <RotateCcw size={14} />
                Reset to Default
              </button>
            </div>
          </div>
        </div>

        {/* Gesture drag-and-drop playground */}
        <section
          className="settings-card"
          style={{ marginTop: 22, padding: 22 }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <div>
              <h3 style={{ margin: 0 }}>GESTURE DRAG & DROP</h3>

              <p style={{ marginTop: 8 }}>
                Calibrate, move your cursor over a tile, then pinch
                and hold for 350 ms. Move your hand and release to
                drop it.
              </p>
            </div>

            <span
              style={{
                color: isDragging ? "#85f5d0" : "#aab7ce",
                fontSize: 12,
              }}
            >
              {isDragging ? "● DRAGGING" : "● READY"}
            </span>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns:
                "repeat(auto-fit, minmax(145px, 1fr))",
              gap: 12,
              marginTop: 18,
              minHeight: 120,
            }}
          >
            {[
              {
                name: "Launch tile",
                detail: "Move this tile",
                icon: "✦",
              },
              {
                name: "Workspace tile",
                detail: "Try dragging me",
                icon: "▦",
              },
              {
                name: "Creative tile",
                detail: "Drop anywhere nearby",
                icon: "◇",
              },
            ].map((item) => (
              <div
                key={item.name}
                data-gesture-draggable
                data-gesture-name={item.name}
                style={{
                  position: "relative",
                  minHeight: 112,
                  padding: 16,
                  borderRadius: 14,
                  border: "1px solid rgba(133,245,208,.28)",
                  background:
                    "linear-gradient(145deg, rgba(133,245,208,.12), rgba(255,255,255,.035))",
                  color: "#eaf3ff",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  gap: 10,
                  cursor: "grab",
                  userSelect: "none",
                  touchAction: "none",
                }}
              >
                <span style={{ fontSize: 25, color: "#85f5d0" }}>
                  {item.icon}
                </span>

                <span>
                  <strong
                    style={{
                      display: "block",
                      fontSize: 13,
                    }}
                  >
                    {item.name}
                  </strong>

                  <small style={{ color: "#aab7ce" }}>
                    {item.detail}
                  </small>
                </span>
              </div>
            ))}
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              marginTop: 16,
              color: "#aab7ce",
              fontSize: 12,
            }}
          >
            <span>{dragStatus}</span>
            <span>DROPS COMPLETED: {dragCount}</span>
          </div>
        </section>

        {error && (
          <div className="error-message">{error}</div>
        )}

        <footer className="footer">
          <span>GESTUREOS © 2026</span>
          <span>POWERED BY MEDIAPIPE · REACT</span>
        </footer>
      </section>
    </main>
  );
}

export default App;
