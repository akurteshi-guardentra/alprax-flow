import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Bug, ChevronDown, ChevronUp, Download } from 'lucide-react';
import { ENV } from '@/config/environment';

interface DebugPanelProps {
  className?: string;
}

export function ProductionDebugPanel({ className }: DebugPanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  if (!ENV.isDevelopment && !ENV.FEATURES.ENABLE_DEBUG_PANEL) return null;
  const mode = ENV.isDevelopment ? 'development' : 'production';

  const downloadDebugData = () => {
    // Construct only approved public diagnostics; never serialize existing runtime objects.
    const diagnostics = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      environment: mode,
    };
    let url: string | undefined;
    let anchor: HTMLAnchorElement | undefined;
    setExportFailed(false);
    try {
      const blob = new Blob([JSON.stringify(diagnostics, null, 2)], { type: 'application/json' });
      url = URL.createObjectURL(blob);
      anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `alprax-diagnostics-${Date.now()}.json`;
      document.body.appendChild(anchor);
      anchor.click();
    } catch {
      setExportFailed(true);
    } finally {
      anchor?.remove();
      if (url) URL.revokeObjectURL(url);
    }
  };

  return <div className={`fixed bottom-4 right-4 z-50 ${className ?? ''}`}>
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger asChild>
        <Button variant="outline" size="sm" className="bg-black/80 border-white/20 text-white hover:bg-black/90">
          <Bug className="w-4 h-4 mr-2" />Debug
          {isOpen ? <ChevronUp className="w-4 h-4 ml-2" /> : <ChevronDown className="w-4 h-4 ml-2" />}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Card className="w-96 max-h-96 mt-2 bg-black/90 border-white/20">
          <CardHeader className="pb-3">
            <CardTitle className="text-white text-sm flex items-center justify-between">
              Debug Panel
              <Button variant="ghost" size="sm" onClick={downloadDebugData} aria-label="Download diagnostics" className="h-6 px-2 text-xs text-white/70 hover:text-white">
                <Download className="w-3 h-3" />
              </Button>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Badge variant={ENV.isDevelopment ? 'secondary' : 'default'}>{ENV.isDevelopment ? 'Development' : 'Production'}</Badge>
            <p className="text-white/70 text-xs">The diagnostic download contains only the environment mode and export time. Account details, stored data, errors and activity are not included.</p>
            {exportFailed && <p role="alert" className="text-white/70 text-xs">Diagnostics could not be downloaded. Try again.</p>}
          </CardContent>
        </Card>
      </CollapsibleContent>
    </Collapsible>
  </div>;
}
