import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { 
  Smartphone, 
  Battery, 
  Wifi, 
  Signal, 
  RotateCcw, 
  MapPin,
  Eye,
  EyeOff
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useDeviceOrientation } from '@/hooks/use-device-orientation';
import { useNetworkConditions } from '@/hooks/use-network-conditions';

interface DeviceInfo {
  platform: string;
  userAgent: string;
  screenWidth: number;
  screenHeight: number;
  pixelRatio: number;
  colorDepth: number;
  language: string;
  cookieEnabled: boolean;
  onlineStatus: boolean;
}

interface BatteryInfo {
  level: number | null;
  charging: boolean | null;
  chargingTime: number | null;
  dischargingTime: number | null;
}

interface OptionalBattery {
  level?: unknown;
  charging?: unknown;
  chargingTime?: unknown;
  dischargingTime?: unknown;
  addEventListener: EventTarget['addEventListener'];
  removeEventListener: EventTarget['removeEventListener'];
}
function isBattery(value: unknown): value is OptionalBattery {
  return !!value && typeof value === 'object'
    && 'addEventListener' in value && typeof value.addEventListener === 'function'
    && 'removeEventListener' in value && typeof value.removeEventListener === 'function';
}
const emptyBattery: BatteryInfo = { level: null, charging: null, chargingTime: null, dischargingTime: null };
const emptyLocation = { latitude: null, longitude: null, accuracy: null };

export function DeviceInfoPanel() {
  const [isVisible, setIsVisible] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [batteryInfo, setBatteryInfo] = useState<BatteryInfo>({
    level: null,
    charging: null,
    chargingTime: null,
    dischargingTime: null
  });
  const [geolocation, setGeolocation] = useState<{
    latitude: number | null;
    longitude: number | null;
    accuracy: number | null;
  }>({
    latitude: null,
    longitude: null,
    accuracy: null
  });

  const { connectionQuality, effectiveType } = useNetworkConditions();
  const { 
    orientation, 
    isSupported: orientationSupported, 
    portrait, 
    landscape,
    startListening: startOrientationListening
  } = useDeviceOrientation();

  const session = useRef<object | null>(null);
  const pendingLocation = useRef<object | null>(null);
  const [locationStatus, setLocationStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  useLayoutEffect(() => {
    const current = isVisible ? {} : null;
    session.current = current;
    pendingLocation.current = null;
    setGeolocation(emptyLocation);
    setLocationStatus('idle');
    return () => { session.current = null; pendingLocation.current = null; };
  }, [isVisible]);

  useEffect(() => {
    if (!isVisible) return;
    let active = true;
    const origin = session.current;
    let detach = () => {};
    const current = () => active && session.current === origin;
    setDeviceInfo({ platform: navigator.platform, userAgent: navigator.userAgent,
      screenWidth: screen.width, screenHeight: screen.height, pixelRatio: window.devicePixelRatio,
      colorDepth: screen.colorDepth, language: navigator.language,
      cookieEnabled: navigator.cookieEnabled, onlineStatus: navigator.onLine });
    setBatteryInfo(emptyBattery);
    const loadBattery = async () => {
      try {
        if (!('getBattery' in navigator) || typeof navigator.getBattery !== 'function') return;
        const battery: unknown = await navigator.getBattery();
        if (!current() || !isBattery(battery)) return;
        const update = () => {
          if (!current()) return;
          const time = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
          setBatteryInfo({
            level: typeof battery.level === 'number' && Number.isFinite(battery.level) && battery.level >= 0 && battery.level <= 1 ? Math.round(battery.level * 100) : null,
            charging: typeof battery.charging === 'boolean' ? battery.charging : null,
            chargingTime: time(battery.chargingTime), dischargingTime: time(battery.dischargingTime),
          });
        };
        update();
        detach = () => {
          for (const event of ['levelchange', 'chargingchange']) {
            try { battery.removeEventListener(event, update); } catch { /* Optional capability may be malformed. */ }
          }
        };
        battery.addEventListener('levelchange', update);
        battery.addEventListener('chargingchange', update);
      } catch {
        detach();
        if (current()) console.info('Battery information unavailable');
      }
    };
    void loadBattery();
    return () => { active = false; detach(); };
  }, [isVisible]);

  const getGeolocation = () => {
    const origin = session.current;
    if (!origin || pendingLocation.current) return;
    const request = {};
    pendingLocation.current = request;
    setGeolocation(emptyLocation);
    setLocationStatus('loading');
    const current = () => session.current === origin && pendingLocation.current === request;
    const fail = () => {
      if (!current()) return;
      pendingLocation.current = null;
      setLocationStatus('error');
    };
    try {
      if (!navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== 'function') { fail(); return; }
      navigator.geolocation.getCurrentPosition(position => {
        if (!current()) return;
        const coords = position?.coords;
        if (!coords || !Number.isFinite(coords.latitude) || Math.abs(coords.latitude) > 90
          || !Number.isFinite(coords.longitude) || Math.abs(coords.longitude) > 180
          || !Number.isFinite(coords.accuracy) || coords.accuracy < 0) { fail(); return; }
        pendingLocation.current = null;
        setGeolocation({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy });
        setLocationStatus('idle');
      }, fail, { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 });
    } catch { fail(); }
  };

  const getConnectionIcon = () => {
    switch (connectionQuality as string) {
      case 'excellent':
        return <Wifi className="w-4 h-4 text-green-400" />;
      case 'good':
        return <Signal className="w-4 h-4 text-blue-400" />;
      case 'moderate':
        return <Signal className="w-4 h-4 text-yellow-400" />;
      case 'poor':
        return <Signal className="w-4 h-4 text-red-400" />;
      default:
        return <Wifi className="w-4 h-4 text-gray-400" />;
    }
  };

  const getBatteryIcon = () => {
    if (batteryInfo.level === null) return <Battery className="w-4 h-4" />;
    
    const level = batteryInfo.level;
    let className = "w-4 h-4";
    
    if (level > 50) className += " text-green-400";
    else if (level > 20) className += " text-yellow-400";
    else className += " text-red-400";
    
    return <Battery className={className} />;
  };

  if (!isVisible) {
    return (
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setIsVisible(true)}
        className="fixed bottom-32 right-4 z-40 bg-black/80 text-white hover:bg-black/90"
      >
        <Smartphone className="w-4 h-4 mr-1" />
        Device
      </Button>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, x: 300 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 300 }}
      className="fixed bottom-32 right-4 z-40 w-80"
    >
      <Card className="bg-black/90 border-white/20">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm text-white flex items-center gap-2">
              <Smartphone className="w-4 h-4" />
              Device Info
            </CardTitle>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Hide device information"
              onClick={() => { session.current = null; pendingLocation.current = null; setIsVisible(false); }}
              className="text-white hover:bg-white/10 h-6 w-6 p-0"
            >
              <EyeOff className="w-3 h-3" />
            </Button>
          </div>
        </CardHeader>
        
        <CardContent className="pt-0 space-y-3 text-xs">
          {/* Quick Stats */}
          <div className="grid grid-cols-2 gap-2">
            <div className="flex items-center gap-2">
              {getConnectionIcon()}
              <span className="text-white/70">
                {connectionQuality} ({effectiveType})
              </span>
            </div>
            
            {batteryInfo.level !== null && (
              <div className="flex items-center gap-2">
                {getBatteryIcon()}
                <span className="text-white/70">
                  {batteryInfo.level}% {batteryInfo.charging ? '⚡' : ''}
                </span>
              </div>
            )}
          </div>

          {/* Screen & Device */}
          {deviceInfo && (
            <div className="space-y-1">
              <div className="text-white/50 text-xs font-medium">Screen</div>
              <div className="text-white/70">
                {deviceInfo.screenWidth} × {deviceInfo.screenHeight} 
                ({deviceInfo.pixelRatio}x)
              </div>
              <div className="text-white/70">
                {portrait ? 'Portrait' : 'Landscape'} • {deviceInfo.colorDepth}-bit
              </div>
            </div>
          )}

          {/* Orientation */}
          {orientationSupported && orientation && (
            <div className="space-y-1">
              <div className="text-white/50 text-xs font-medium">Orientation</div>
              <div className="grid grid-cols-3 gap-2 text-white/70">
                <div>α: {orientation.alpha?.toFixed(0)}°</div>
                <div>β: {orientation.beta?.toFixed(0)}°</div>
                <div>γ: {orientation.gamma?.toFixed(0)}°</div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={startOrientationListening}
                className="text-xs text-blue-300 hover:text-blue-200"
              >
                <RotateCcw className="w-3 h-3 mr-1" />
                Start Tracking
              </Button>
            </div>
          )}

          {/* Location */}
          <Button variant="ghost" size="sm" onClick={getGeolocation} disabled={locationStatus === 'loading'}>
            {locationStatus === 'loading' ? 'Requesting location...' : 'Show location'}
          </Button>
          {locationStatus === 'error' && <p role="alert" className="text-white/70">Location is unavailable. Try again.</p>}
          {geolocation.latitude !== null && (
            <div className="space-y-1">
              <div className="text-white/50 text-xs font-medium">Location</div>
              <div className="text-white/70 flex items-center gap-1">
                <MapPin className="w-3 h-3" />
                {geolocation.latitude.toFixed(4)}, {geolocation.longitude?.toFixed(4)}
              </div>
              <div className="text-white/50">
                Accuracy: ±{geolocation.accuracy?.toFixed(0)}m
              </div>
            </div>
          )}

          {/* Capabilities */}
          <div className="space-y-1">
            <div className="text-white/50 text-xs font-medium">Capabilities</div>
            <div className="flex flex-wrap gap-1">
              <Badge variant="secondary" className="text-xs">
                {deviceInfo?.onlineStatus ? 'Online' : 'Offline'}
              </Badge>
              {batteryInfo.level !== null && (
                <Badge variant="secondary" className="text-xs">
                  Battery API
                </Badge>
              )}
              {orientationSupported && (
                <Badge variant="secondary" className="text-xs">
                  Orientation
                </Badge>
              )}
              {'geolocation' in navigator && (
                <Badge variant="secondary" className="text-xs">
                  GPS
                </Badge>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}