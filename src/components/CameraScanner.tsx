import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, Zap, X } from 'lucide-react';

interface CameraScannerProps {
  onCapture: (file: File) => void;
  disabled?: boolean;
}

export function CameraScanner({ onCapture, disabled }: CameraScannerProps) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceIdx, setDeviceIdx] = useState(0);
  const [ready, setReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const stopCamera = useCallback((s: MediaStream | null) => {
    s?.getTracks().forEach((t) => t.stop());
  }, []);

  const close = useCallback(() => {
    stopCamera(stream);
    setStream(null);
    setReady(false);
    setOpen(false);
  }, [stream, stopCamera]);

  const startCamera = useCallback(async (idx: number) => {
    setError('');
    setReady(false);
    try {
      const constraints: MediaStreamConstraints = {
        video: devices.length > 1
          ? { deviceId: { exact: devices[idx].deviceId } }
          : { facingMode: 'environment', width: { ideal: 2560 }, height: { ideal: 1440 } },
        audio: false,
      };
      const s = await navigator.mediaDevices.getUserMedia(constraints);
      setStream(s);
      if (videoRef.current) {
        videoRef.current.srcObject = s;
        await videoRef.current.play().catch(() => {});
      }
      setReady(true);
      if (devices.length === 0) {
        const list = navigator.mediaDevices.enumerateDevices
          ? (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
          : [];
        setDevices(list);
      }
    } catch (e) {
      setError(
        e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'NotFoundError')
          ? 'Camera access was blocked or no camera was found. Please allow camera permission and try again, or use "Choose photo".'
          : 'The camera could not be started. Please try again or upload a photo instead.'
      );
    }
  }, [devices]);

  useEffect(() => {
    if (open && devices.length > 0 && !stream) void startCamera(deviceIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, devices]);

  useEffect(() => () => stopCamera(stream), [stream, stopCamera]);

  const capture = () => {
    const video = videoRef.current;
    if (!video || !ready || video.videoWidth === 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setError('The photo could not be captured. Please try again.');
          return;
        }
        const file = new File([blob], `scan-${Date.now()}.png`, { type: 'image/png' });
        close();
        onCapture(file);
      },
      'image/png',
      0.98
    );
  };

  if (!open) {
    return (
      <>
        <button
          onClick={() => {
            setOpen(true);
            setError('');
          }}
          disabled={disabled}
          className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-800 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Camera className="h-4 w-4" />
          Scan with camera
        </button>
      </>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm">
      <div className="flex items-center justify-between px-5 py-4 text-white">
        <p className="text-sm font-medium">Position the label inside the frame</p>
        <button
          onClick={close}
          className="rounded-lg p-2 transition hover:bg-white/10"
          aria-label="Close camera"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="relative mx-auto flex w-full max-w-2xl flex-1 items-center justify-center overflow-hidden rounded-2xl border border-white/20 bg-black">
        <video ref={videoRef} playsInline muted className="h-full w-full object-contain" />
        {ready && (
          <div className="pointer-events-none absolute inset-6">
            <div className="absolute inset-0 rounded-xl border-2 border-white/70" />
            <div className="absolute left-1/2 top-0 h-full w-0.5 -translate-x-1/2 bg-emerald-400/70" />
            <div className="absolute left-0 top-1/3 h-0.5 w-full bg-emerald-400/40" />
            <div className="absolute bottom-0 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[11px] text-white">
              Fill the frame with the label · hold steady
            </div>
          </div>
        )}
        {!ready && !error && (
          <div className="absolute inset-0 flex items-center justify-center">
            <RefreshCw className="h-8 w-8 animate-spin text-white/70" />
          </div>
        )}
      </div>

      {error && (
        <div className="mx-auto mt-4 max-w-2xl rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      <div className="flex items-center justify-center gap-6 py-6">
        {devices.length > 1 && (
          <button
            onClick={() => {
              const next = (deviceIdx + 1) % devices.length;
              setDeviceIdx(next);
              stopCamera(stream);
              setStream(null);
              void startCamera(next);
            }}
            className="rounded-full bg-white/10 p-3 text-white transition hover:bg-white/20"
            aria-label="Switch camera"
          >
            <RefreshCw className="h-5 w-5" />
          </button>
        )}
        <button
          onClick={capture}
          disabled={!ready}
          className="inline-flex items-center gap-2 rounded-full bg-emerald-500 px-8 py-4 font-semibold text-white shadow-lg transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Zap className="h-5 w-5" />
          Capture &amp; scan
        </button>
      </div>
    </div>
  );
}
