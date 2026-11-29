import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, Tooltip } from '@motus-ai/seed-sdk/react';
import { SidebarToggleButton } from './SidebarToggleButton';

export function WindowNavigation({
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  showSidebarToggle,
  collapsed,
  onToggle,
  className,
}: {
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  showSidebarToggle: boolean;
  collapsed: boolean;
  onToggle: () => void;
  className: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={`flex items-center gap-1 [-webkit-app-region:no-drag] ${className}`}>
      <Tooltip content={t('nav.goBack')} side="bottom">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('nav.goBack')}
          disabled={!canGoBack}
          onClick={onBack}
          className="text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={16} strokeWidth={1.7} />
        </Button>
      </Tooltip>
      <Tooltip content={t('nav.goForward')} side="bottom">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('nav.goForward')}
          disabled={!canGoForward}
          onClick={onForward}
          className="text-muted-foreground hover:text-foreground"
        >
          <ArrowRight size={16} strokeWidth={1.7} />
        </Button>
      </Tooltip>
      {showSidebarToggle && <SidebarToggleButton collapsed={collapsed} onToggle={onToggle} />}
    </div>
  );
}
