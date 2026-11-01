import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePerformanceMonitor } from '@/hooks/use-performance-monitor';

type Metrics = ReturnType<typeof usePerformanceMonitor>['metrics'];
const vitals: { name: string; key: keyof Metrics; unit: string; threshold: number }[] = [
  { name: 'First Contentful Paint', key: 'firstContentfulPaint', unit: 'ms', threshold: 1800 },
  { name: 'Largest Contentful Paint', key: 'largestContentfulPaint', unit: 'ms', threshold: 2500 },
  { name: 'First Input Delay', key: 'firstInputDelay', unit: 'ms', threshold: 100 },
  { name: 'Cumulative Layout Shift', key: 'cumulativeLayoutShift', unit: '', threshold: 0.1 },
];
function observed(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function metricValue(value: number | undefined, unit: string) {
  return observed(value) ? `${value.toFixed(unit === '' ? 3 : 0)}${unit}` : 'Unavailable';
}

/** Displays only monitor observations; this component does not run load tests. */
export function PerformanceAnalyzer() {
  const { metrics, isSupported } = usePerformanceMonitor('PerformanceAnalyzer');
  const available = (key: keyof Metrics) => isSupported ? metrics[key] : undefined;
  return (
    <section className="w-full space-y-6" aria-label="Performance analyzer">
      <Card>
        <CardHeader><CardTitle>Performance Analyzer</CardTitle></CardHeader>
        <CardContent>
          <p role="status">{isSupported
            ? 'Measurements appear when reported by this browser. Missing measurements are unavailable.'
            : 'Performance monitoring is unavailable in this browser.'}</p>
        </CardContent>
      </Card>
      <Tabs defaultValue="metrics" className="w-full">
        <TabsList className="grid grid-cols-4 w-full">
          <TabsTrigger value="metrics">Metrics</TabsTrigger>
          <TabsTrigger value="load">Load Tests</TabsTrigger>
          <TabsTrigger value="network">Network</TabsTrigger>
          <TabsTrigger value="resources">Resources</TabsTrigger>
        </TabsList>
        <TabsContent value="metrics" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {vitals.map(metric => {
              const value = available(metric.key);
              const status = observed(value)
                ? value > metric.threshold * 1.5 ? 'Critical' : value > metric.threshold ? 'Warning' : 'Good'
                : 'Unavailable';
              return (
                <Card key={metric.key} aria-label={metric.name}>
                  <CardHeader><CardTitle>{metric.name}</CardTitle></CardHeader>
                  <CardContent className="space-y-2">
                    <p>{metricValue(value, metric.unit)}</p>
                    <Badge>{status}</Badge>
                    <p className="text-sm text-muted-foreground">Reference threshold: {metric.threshold}{metric.unit}</p>
                  </CardContent>
                </Card>
              );
            })}
            {['Time to Interactive', 'Bundle Size'].map(name => (
              <Card key={name} aria-label={name}>
                <CardHeader><CardTitle>{name}</CardTitle></CardHeader>
                <CardContent>Unavailable — this monitor does not report this measurement.</CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>
        <TabsContent value="load">
          <Card>
            <CardHeader><CardTitle>Load testing unavailable</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p>No load-test service or verified results are connected to this panel.</p>
              <button type="button" disabled className="rounded-md bg-muted px-4 py-2">Load testing unavailable</button>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="network">
          <Card>
            <CardHeader><CardTitle>Browser observations</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p>Page Load Time: {metricValue(available('pageLoad'), 'ms')}</p>
              <p>DOM Nodes: {observed(available('domNodes')) ? available('domNodes') : 'Unavailable'}</p>
              <p>Connection Speed: Unavailable</p>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="resources">
          <Card>
            <CardHeader><CardTitle>Resource Usage</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p>Memory Usage: {observed(available('memoryUsage')) ? `${available('memoryUsage').toFixed(2)} MB` : 'Unavailable'}</p>
              <p>Heap Limit: Unavailable</p>
              <p>Memory utilization: Unavailable — no heap limit is reported by this monitor.</p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </section>
  );
}
