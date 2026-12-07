import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { resourceCardGridClass } from '../../components/ResourceCard';
import { ObsidianIntegrationCard } from './ObsidianIntegrationCard';
import type { ObsidianIntegration } from './use-obsidian-integration';

export function AppIntegrationsSection({ obsidian }: { obsidian: ObsidianIntegration }) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="mb-7 mt-4">
      <div className="pl-2 pr-1">
        <h3 id={headingId} className="m-0 text-[16px] font-medium">{t('plugins.integrationsSection')}</h3>
      </div>
      <div className={resourceCardGridClass()}>
        <ObsidianIntegrationCard {...obsidian} />
      </div>
    </section>
  );
}
