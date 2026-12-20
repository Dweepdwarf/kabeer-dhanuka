"""
VISION / JARVIS Phase 6 — Separate Camera Process (Shared-Memory Ring Buffer).

Design targets (Windows 11, Ryzen 5 7535HS, RTX 3050 6GB, 16GB RAM):
- Runs as an isolated OS process so camera I/O and local vision inference NEVER block UI or voice.
- Shares latest frame with vision workers via `multiprocessing.shared_memory`.
- Recording is STRICTLY OFF by default; no frames leave the device unless user approves an online query.
- Sub-100ms kill switch (`stop_event.set()` / SIGTERM) releases camera device & unlinks shared memory.
- Optional local ONNX slots:
  - InsightFace (w600k_r50.onnx / buffalo_l) — enrolled local embeddings only
  - YOLO (yolov8n.onnx) — local object detection
"""

from __future__ import annotations

import argparse
import os
import signal
import sys
import threading
import time
from dataclasses import dataclass
from multiprocessing import shared_memory
from typing import Optional


@dataclass
class CameraConfig:
    device_index: int = 0
    width: int = 640
    height: int = 480
    target_fps: int = 30
    recording_enabled: bool = False  # OFF by default (privacy invariant)
    shm_name: str = "vision_phase6_frame_shm"


class SharedFrameRing:
    """Single-slot zero-copy shared memory buffer with sequence header (16 bytes)."""

    HEADER_BYTES = 16  # 8-byte seq uint64 + 8-byte timestamp_ms float64

    def __init__(self, width: int, height: int, channels: int = 3, name: Optional[str] = None):
        self.width = width
        self.height = height
        self.channels = channels
        self.payload_bytes = width * height * channels
        self.total_bytes = self.HEADER_BYTES + self.payload_bytes
        self.shm = shared_memory.SharedMemory(create=True, size=self.total_bytes, name=name)
        self.seq = 0

    def write(self, frame_bytes: bytes) -> int:
        if len(frame_bytes) > self.payload_bytes:
            raise ValueError("Frame exceeds shared-memory buffer capacity.")
        self.seq += 1
        buf = self.shm.buf
        buf[0:8] = self.seq.to_bytes(8, byteorder="little", signed=False)
        ts_ms = int(time.time() * 1000)
        buf[8:16] = ts_ms.to_bytes(8, byteorder="little", signed=False)
        buf[self.HEADER_BYTES : self.HEADER_BYTES + len(frame_bytes)] = frame_bytes
        return self.seq

    def read_meta(self) -> tuple[int, int]:
        buf = self.shm.buf
        seq = int.from_bytes(buf[0:8], byteorder="little", signed=False)
        ts_ms = int.from_bytes(buf[8:16], byteorder="little", signed=False)
        return seq, ts_ms

    def close_and_unlink(self) -> None:
        try:
            self.shm.close()
        finally:
            try:
                self.shm.unlink()
            except FileNotFoundError:
                pass


class CameraWorkerProcess:
    def __init__(self, cfg: CameraConfig):
        self.cfg = cfg
        self.stop_event = threading.Event()
        self.ring: Optional[SharedFrameRing] = None
        self.frames_captured = 0

    def kill(self) -> float:
        t0 = time.perf_counter()
        self.stop_event.set()
        if self.ring is not None:
            self.ring.close_and_unlink()
            self.ring = None
        return (time.perf_counter() - t0) * 1000.0

    def run(self) -> None:
        try:
            import cv2  # type: ignore
        except ImportError:
            print("[camera_worker] OpenCV not installed in this environment; exiting cleanly.", file=sys.stderr)
            return

        if self.cfg.recording_enabled:
            print("[camera_worker] Recording explicitly enabled by user.")

        cap = cv2.VideoCapture(self.cfg.device_index)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.cfg.width)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.cfg.height)
        cap.set(cv2.CAP_PROP_FPS, self.cfg.target_fps)

        if not cap.isOpened():
            print(f"[camera_worker] Unable to open camera index {self.cfg.device_index}.", file=sys.stderr)
            return

        self.ring = SharedFrameRing(self.cfg.width, self.cfg.height, 3, name=None)
        frame_interval = 1.0 / max(1, min(60, self.cfg.target_fps))
        print(f"[camera_worker] Ready shm={self.ring.shm.name} {self.cfg.width}x{self.cfg.height}@{self.cfg.target_fps}fps recording=OFF")

        try:
            while not self.stop_event.is_set():
                t0 = time.perf_counter()
                ok, frame = cap.read()
                if not ok:
                    time.sleep(0.01)
                    continue
                if frame.shape[1] != self.cfg.width or frame.shape[0] != self.cfg.height:
                    frame = cv2.resize(frame, (self.cfg.width, self.cfg.height))
                if self.ring is not None:
                    self.ring.write(frame.tobytes())
                    self.frames_captured += 1
                elapsed = time.perf_counter() - t0
                sleep_s = frame_interval - elapsed
                if sleep_s > 0:
                    self.stop_event.wait(sleep_s)
        finally:
            cap.release()
            self.kill()


def run_self_test() -> int:
    ring = SharedFrameRing(64, 48, 3)
    dummy = b"\x00" * (64 * 48 * 3)
    t0 = time.perf_counter()
    for _ in range(30):
        seq = ring.write(dummy)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    read_seq, read_ts = ring.read_meta()
    assert seq == 30 and read_seq == 30 and read_ts > 0, "Shared-memory sequence mismatch"
    kill_t0 = time.perf_counter()
    ring.close_and_unlink()
    kill_ms = (time.perf_counter() - kill_t0) * 1000.0
    print(f"SELF_TEST_OK shm_30_frames_ms={elapsed_ms:.2f} kill_unlink_ms={kill_ms:.2f} recording_default=OFF")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="VISION Phase 6 Shared-Memory Camera Worker")
    parser.add_argument("--device", type=int, default=0)
    parser.add_argument("--width", type=int, default=640)
    parser.add_argument("--height", type=int, default=480)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()

    worker = CameraWorkerProcess(
        CameraConfig(device_index=args.device, width=args.width, height=args.height, target_fps=args.fps)
    )

    def _handle_signal(_sig: int, _frame: object) -> None:
        ms = worker.kill()
        print(f"[camera_worker] Kill switch executed in {ms:.2f}ms")
        sys.exit(0)

    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)
    worker.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
