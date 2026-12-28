
import { useCallback, useEffect, useRef, useState } from "react";
import {
  FilesetResolver,
  HandLandmarker,
} from "@mediapipe/tasks-vision";

export type HandPoint = {
  x: number;
  y: number;
};

export type TrackingData = {
  landmarks: HandPoint[];
  cursor: HandPoint | null;
  rawCursor: HandPoint | null;
  isPinching: boolean;
  fingersUp: number;
  isScrolling: boolean;
  isPaused: boolean;
};

type CalibrationBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

const PINCH_THRESHOLD = 0.045;
const CLICK_COOLDOWN = 180;
const DRAG_HOLD_DURATION = 350;

const CALIBRATION_TARGETS = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

function clamp(value: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

// Adaptive cursor smoothing
function smoothPoint(
  previous: HandPoint | null,
  target: HandPoint
): HandPoint {
  if (!previous) return target;

  const dx = target.x - previous.x;
  const dy = target.y - previous.y;
  const distance = Math.hypot(dx, dy);

  const smoothing = clamp(
    0.12 + distance * 3,
    0.12,
    0.65
  );

  return {
    x: previous.x + dx * smoothing,
    y: previous.y + dy * smoothing,
  };
}

// Four-corner calibration mapping
function mapCalibratedPoint(
  point: HandPoint,
  bounds: CalibrationBounds
): HandPoint {
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;

  if (width < 0.05 || height < 0.05) {
    return point;
  }

  return {
    x: clamp((point.x - bounds.minX) / width),
    y: clamp((point.y - bounds.minY) / height),
  };
}

// Apply cursor sensitivity around screen center
function applySensitivity(
  point: HandPoint,
  sensitivity: number
): HandPoint {
  return {
    x: clamp(0.5 + (point.x - 0.5) * sensitivity),
    y: clamp(0.5 + (point.y - 0.5) * sensitivity),
  };
}

export function useHandTracking() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const animationRef = useRef<number | null>(null);

  const rawCursorRef = useRef<HandPoint | null>(null);
  const smoothCursorRef = useRef<HandPoint | null>(null);

  const lastPinchRef = useRef(false);
  const lastClickTimeRef = useRef(0);

  // Drag detection
  const pinchStartTimeRef = useRef<number | null>(null);
  const dragActiveRef = useRef(false);

  const lastScrollYRef = useRef<number | null>(null);
  const lastScrollTimeRef = useRef(0);

  const calibrationPointsRef = useRef<HandPoint[]>([]);
  const calibrationBoundsRef = useRef<CalibrationBounds | null>(null);

  // Sensitivity settings
  const [cursorSensitivity, setCursorSensitivityState] =
    useState(1.0);

  const cursorSensitivityRef = useRef(1.0);

  const setCursorSensitivity = useCallback((value: number) => {
    const nextValue = clamp(value, 0.5, 2.0);

    cursorSensitivityRef.current = nextValue;
    setCursorSensitivityState(nextValue);

    // Prevent cursor jumps when changing sensitivity
    smoothCursorRef.current = null;
  }, []);

  const [cameraActive, setCameraActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [calibrationStep, setCalibrationStep] = useState(0);
  const [calibrationComplete, setCalibrationComplete] = useState(false);

  const [tracking, setTracking] = useState<TrackingData>({
    landmarks: [],
    cursor: null,
    rawCursor: null,
    isPinching: false,
    fingersUp: 0,
    isScrolling: false,
    isPaused: false,
  });

  // Initialize MediaPipe
  const initialize = useCallback(async () => {
    if (landmarkerRef.current) return;

    try {
      setLoading(true);
      setError("");

      const vision = await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
      );

      const options = {
        runningMode: "VIDEO" as const,
        numHands: 1,
        baseOptions: {
          modelAssetPath:
            "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
        },
      };

      try {
        landmarkerRef.current =
          await HandLandmarker.createFromOptions(vision, {
            ...options,
            baseOptions: {
              ...options.baseOptions,
              delegate: "GPU",
            },
          });
      } catch {
        console.warn("GPU unavailable. Using CPU.");

        landmarkerRef.current =
          await HandLandmarker.createFromOptions(vision, {
            ...options,
            baseOptions: {
              ...options.baseOptions,
              delegate: "CPU",
            },
          });
      }
    } catch (err) {
      console.error(err);
      setError("Unable to initialize hand tracking.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Start calibration
  const startCalibration = useCallback(() => {
    calibrationPointsRef.current = [];
    calibrationBoundsRef.current = null;

    setCalibrationStep(1);
    setCalibrationComplete(false);

    smoothCursorRef.current = null;
    lastPinchRef.current = false;
    pinchStartTimeRef.current = null;
    dragActiveRef.current = false;
  }, []);

  // Capture calibration point
  const captureCalibrationPoint = useCallback(() => {
    const point = rawCursorRef.current;

    if (!point || calibrationStep < 1 || calibrationStep > 4) {
      return false;
    }

    const updatedPoints = [
      ...calibrationPointsRef.current,
      { ...point },
    ];

    calibrationPointsRef.current = updatedPoints;

    if (updatedPoints.length === 4) {
      const xs = updatedPoints.map(item => item.x);
      const ys = updatedPoints.map(item => item.y);

      const bounds: CalibrationBounds = {
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys),
      };

      if (
        bounds.maxX - bounds.minX < 0.05 ||
        bounds.maxY - bounds.minY < 0.05
      ) {
        calibrationPointsRef.current = [];
        calibrationBoundsRef.current = null;

        setCalibrationStep(1);
        setError(
          "Calibration points are too close. Please try again."
        );

        return false;
      }

      calibrationBoundsRef.current = bounds;

      setCalibrationComplete(true);
      setCalibrationStep(0);
      setError("");

      smoothCursorRef.current = null;
    } else {
      setCalibrationStep(updatedPoints.length + 1);
    }

    return true;
  }, [calibrationStep]);

  // Reset calibration
  const resetCalibration = useCallback(() => {
    calibrationPointsRef.current = [];
    calibrationBoundsRef.current = null;

    setCalibrationStep(0);
    setCalibrationComplete(false);

    smoothCursorRef.current = null;
    pinchStartTimeRef.current = null;
    dragActiveRef.current = false;
  }, []);

  // Reset tracking
  const resetTracking = useCallback(() => {
    if (dragActiveRef.current) {
      window.dispatchEvent(
        new CustomEvent("gesture-drag-end", {
          detail: {
            x: smoothCursorRef.current?.x ?? 0,
            y: smoothCursorRef.current?.y ?? 0,
          },
        })
      );
    }

    rawCursorRef.current = null;
    smoothCursorRef.current = null;

    lastPinchRef.current = false;
    pinchStartTimeRef.current = null;
    dragActiveRef.current = false;
    lastScrollYRef.current = null;

    setTracking({
      landmarks: [],
      cursor: null,
      rawCursor: null,
      isPinching: false,
      fingersUp: 0,
      isScrolling: false,
      isPaused: false,
    });
  }, []);

  // Stop camera
  const stopCamera = useCallback(() => {
    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }

    const video = videoRef.current;

    if (video?.srcObject) {
      (video.srcObject as MediaStream)
        .getTracks()
        .forEach(track => track.stop());

      video.srcObject = null;
    }

    resetTracking();
    setCameraActive(false);
  }, [resetTracking]);

  // Start camera
  const startCamera = useCallback(async () => {
    try {
      setError("");

      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }

      if (!landmarkerRef.current) {
        await initialize();
      }

      if (!landmarkerRef.current) return;

      const video = videoRef.current;

      if (!video) {
        setError("Camera video element not found.");
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      video.srcObject = stream;
      await video.play();

      lastPinchRef.current = false;
      pinchStartTimeRef.current = null;
      dragActiveRef.current = false;
      lastScrollYRef.current = null;

      setCameraActive(true);

      const detect = () => {
        const detector = landmarkerRef.current;

        if (!video || !detector) return;

        if (video.readyState >= 2) {
          const result = detector.detectForVideo(
            video,
            performance.now()
          );

          if (result.landmarks.length > 0) {
            const points = result.landmarks[0];

            const thumb = points[4];
            const index = points[8];

            const distance = Math.hypot(
              thumb.x - index.x,
              thumb.y - index.y
            );

            const isPinching = distance < PINCH_THRESHOLD;

            const indexUp = points[8].y < points[6].y;
            const middleUp = points[12].y < points[10].y;
            const ringUp = points[16].y < points[14].y;
            const pinkyUp = points[20].y < points[18].y;

            const fingersUp = [
              indexUp,
              middleUp,
              ringUp,
              pinkyUp,
            ].filter(Boolean).length;

            const isPaused = fingersUp === 4;

            const isScrolling =
              indexUp &&
              middleUp &&
              !ringUp &&
              !pinkyUp;

            // Mirrored camera coordinates
            const rawPoint: HandPoint = {
              x: 1 - index.x,
              y: index.y,
            };

            rawCursorRef.current = rawPoint;

            // Calibration
            const bounds = calibrationBoundsRef.current;

            const mappedPoint = bounds
              ? mapCalibratedPoint(rawPoint, bounds)
              : rawPoint;

            // Apply live sensitivity
            const adjustedPoint = applySensitivity(
              mappedPoint,
              cursorSensitivityRef.current
            );

            // Adaptive smoothing
            smoothCursorRef.current = smoothPoint(
              smoothCursorRef.current,
              adjustedPoint
            );

            const cursor = smoothCursorRef.current;
            const now = performance.now();

            // Pinch, click and drag detection
            if (calibrationComplete && !isPaused) {
              // Pinch has just started
              if (isPinching && !lastPinchRef.current) {
                pinchStartTimeRef.current = now;
                dragActiveRef.current = false;
              }

              // Pinch is being held
              if (
                isPinching &&
                pinchStartTimeRef.current !== null
              ) {
                const holdDuration =
                  now - pinchStartTimeRef.current;

                // Activate drag after holding the pinch
                if (
                  !dragActiveRef.current &&
                  holdDuration >= DRAG_HOLD_DURATION
                ) {
                  dragActiveRef.current = true;

                  window.dispatchEvent(
                    new CustomEvent("gesture-drag-start", {
                      detail: {
                        x: cursor.x,
                        y: cursor.y,
                      },
                    })
                  );
                }

                // Continue moving while dragging
                if (dragActiveRef.current) {
                  window.dispatchEvent(
                    new CustomEvent("gesture-drag-move", {
                      detail: {
                        x: cursor.x,
                        y: cursor.y,
                      },
                    })
                  );
                }
              }

              // Pinch has just ended
              if (!isPinching && lastPinchRef.current) {
                if (dragActiveRef.current) {
                  window.dispatchEvent(
                    new CustomEvent("gesture-drag-end", {
                      detail: {
                        x: cursor.x,
                        y: cursor.y,
                      },
                    })
                  );
                } else if (
                  pinchStartTimeRef.current !== null &&
                  now - pinchStartTimeRef.current <
                    DRAG_HOLD_DURATION &&
                  now - lastClickTimeRef.current >
                    CLICK_COOLDOWN
                ) {
                  // Short pinch = click
                  window.dispatchEvent(
                    new CustomEvent("gesture-click", {
                      detail: {
                        x: cursor.x,
                        y: cursor.y,
                      },
                    })
                  );

                  lastClickTimeRef.current = now;
                }

                pinchStartTimeRef.current = null;
                dragActiveRef.current = false;
              }
            } else if (isPaused && dragActiveRef.current) {
              // End dragging if the user pauses
              window.dispatchEvent(
                new CustomEvent("gesture-drag-end", {
                  detail: {
                    x: cursor.x,
                    y: cursor.y,
                  },
                })
              );

              pinchStartTimeRef.current = null;
              dragActiveRef.current = false;
            }

            lastPinchRef.current = isPinching;

            // Two-finger scrolling
            if (isScrolling && !isPaused) {
              const currentY = points[12].y;

              if (lastScrollYRef.current !== null) {
                const delta =
                  currentY - lastScrollYRef.current;

                if (
                  Math.abs(delta) > 0.002 &&
                  now - lastScrollTimeRef.current > 35
                ) {
                  window.dispatchEvent(
                    new CustomEvent("gesture-scroll", {
                      detail: {
                        deltaY: delta * 1400,
                      },
                    })
                  );

                  lastScrollTimeRef.current = now;
                }
              }

              lastScrollYRef.current = currentY;
            } else {
              lastScrollYRef.current = null;
            }

            setTracking({
              landmarks: points.map(point => ({
                x: point.x,
                y: point.y,
              })),
              cursor,
              rawCursor: rawPoint,
              isPinching,
              fingersUp,
              isScrolling,
              isPaused,
            });
          } else {
            // End drag if the hand disappears
            if (dragActiveRef.current) {
              window.dispatchEvent(
                new CustomEvent("gesture-drag-end", {
                  detail: {
                    x: smoothCursorRef.current?.x ?? 0,
                    y: smoothCursorRef.current?.y ?? 0,
                  },
                })
              );
            }

            lastPinchRef.current = false;
            pinchStartTimeRef.current = null;
            dragActiveRef.current = false;
            lastScrollYRef.current = null;

            rawCursorRef.current = null;
            smoothCursorRef.current = null;

            setTracking({
              landmarks: [],
              cursor: null,
              rawCursor: null,
              isPinching: false,
              fingersUp: 0,
              isScrolling: false,
              isPaused: false,
            });
          }
        }

        animationRef.current = requestAnimationFrame(detect);
      };

      detect();
    } catch (err) {
      console.error(err);
      setError("Camera access failed. Check camera permissions.");
      stopCamera();
    }
  }, [initialize, stopCamera, calibrationComplete]);

  // Cleanup
  useEffect(() => {
    return () => {
      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
      }

      const video = videoRef.current;

      if (video?.srcObject) {
        (video.srcObject as MediaStream)
          .getTracks()
          .forEach(track => track.stop());
      }

      landmarkerRef.current?.close();
      landmarkerRef.current = null;
    };
  }, []);

  return {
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
    calibrationTargets: CALIBRATION_TARGETS,

    // Sensitivity controls
    cursorSensitivity,
    setCursorSensitivity,
  };
}
