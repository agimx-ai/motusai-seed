import { SidebarToggleButton } from './SidebarToggleButton';

export function WindowNavigation({
  showSidebarToggle,
  collapsed,
  onToggle,
  className,
}: {
  showSidebarToggle: boolean;
  collapsed: boolean;
  onToggle: () => void;
  className: string;
}) {
  if (!showSidebarToggle) return null;
  return (
    <div className={`flex items-center [-webkit-app-region:no-drag] ${className}`}>
      <SidebarToggleButton collapsed={collapsed} onToggle={onToggle} />
    </div>
  );
}
