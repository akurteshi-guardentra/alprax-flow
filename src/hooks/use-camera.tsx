import { useState, useRef, useCallback, useLayoutEffect } from 'react';
import { toast } from 'sonner';
import { hapticFeedback } from '@/lib/haptics';

interface CameraOptions {
  facingMode?: 'user' | 'environment';
  width?: number;
  height?: number;
}
interface CameraResult { dataUrl: string; blob: Blob; }
interface OwnedCamera {
  stream: MediaStream;
  ready: boolean;
  video: HTMLVideoElement | null;
  release: () => void;
}
export function useCamera() {
  const [isActive, setIsActive] = useState(false);
  const [isSupported, setIsSupported] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<OwnedCamera | null>(null);
  const sessionRef = useRef<{ generation: number } | null>(null);
  useLayoutEffect(() => {
    const session = { generation: 0 };
    sessionRef.current = session;
    return () => {
      sessionRef.current = null;
      session.generation++;
      streamRef.current?.release();
      streamRef.current = null;
    };
  }, []);
  const checkSupport = useCallback(() => {
    if (!sessionRef.current) return false;
    const supported = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function';
    setIsSupported(supported);
    return supported;
  }, []);
  const startCamera = useCallback(async (options: CameraOptions = {}) => {
    const session = sessionRef.current;
    if (!session) return false;
    const generation = ++session.generation;
    const current = () => sessionRef.current === session && session.generation === generation;
    streamRef.current?.release();
    streamRef.current = null;
    setIsActive(false);
    let owned: OwnedCamera | null = null;
    try {
      if (!checkSupport()) {
        toast.error('Camera not supported on this device');
        return false;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: {
        facingMode: options.facingMode || 'environment', width: options.width || 1280, height: options.height || 720,
      } });
      const tracks = stream.getTracks();
      let released = false;
      owned = {
        stream, ready: false, video: null,
        release: () => {
          if (released) return;
          released = true;
          for (const track of tracks) { try { track.stop(); } catch { /* Release remaining owned tracks. */ } }
          if (owned?.video?.srcObject === stream) owned.video.srcObject = null;
        },
      };
      if (!current()) { owned.release(); return false; }
      streamRef.current = owned;
      const video = videoRef.current;
      if (video) {
        owned.video = video;
        video.srcObject = stream;
        await video.play();
      }
      if (!current()) { owned.release(); return false; }
      owned.ready = true;
      setIsActive(true);
      hapticFeedback('light');
      return true;
    } catch {
      owned?.release();
      if (current()) {
        if (streamRef.current === owned) streamRef.current = null;
        setIsActive(false);
        console.error('Camera start failed');
        toast.error('Failed to access camera');
      }
      return false;
    }
  }, [checkSupport]);
  const stopCamera = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    session.generation++;
    streamRef.current?.release();
    streamRef.current = null;
    setIsActive(false);
    hapticFeedback('light');
  }, []);
  const capturePhoto = useCallback(async (): Promise<CameraResult | null> => {
    const session = sessionRef.current;
    if (!session) return null;
    const generation = session.generation;
    const owned = streamRef.current;
    const video = videoRef.current;
    const current = () => sessionRef.current === session && session.generation === generation && streamRef.current === owned && video?.srcObject === owned?.stream;
    if (!video || !owned?.ready || !isActive || !current()) {
      toast.error('Camera not active');
      return null;
    }
    try {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      context.drawImage(video, 0, 0);
      return await new Promise<CameraResult | null>(resolve => {
        canvas.toBlob(blob => {
          if (!current()) { resolve(null); return; }
          try {
            if (!blob) throw new Error('Photo unavailable');
            const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
            if (!current()) { resolve(null); return; }
            hapticFeedback('medium');
            resolve({ dataUrl, blob });
          } catch {
            if (current()) toast.error('Failed to capture photo');
            resolve(null);
          }
        }, 'image/jpeg', 0.8);
      });
    } catch {
      if (current()) {
        console.error('Camera capture failed');
        toast.error('Failed to capture photo');
      }
      return null;
    }
  }, [isActive]);
  const switchCamera = useCallback(async () => {
    if (!sessionRef.current || !isActive || !streamRef.current?.ready) return;
    const facingMode = streamRef.current.stream.getVideoTracks()[0]?.getSettings()?.facingMode;
    stopCamera();
    await startCamera({ facingMode: facingMode === 'user' ? 'environment' : 'user' });
  }, [isActive, stopCamera, startCamera]);
  return { isActive, isSupported, videoRef, startCamera, stopCamera, capturePhoto, switchCamera, checkSupport };
}
