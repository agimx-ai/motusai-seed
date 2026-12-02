import type {
  ExportLocalTableSpec,
  WorkbenchExportInput,
  WorkbenchExportResult,
} from './workbench-exporter';

export type ExportWorkerParentMessage =
  | {
      type: 'run';
      input: WorkbenchExportInput;
      outputDir: string;
    }
  | {
      type: 'host.result';
      requestId: string;
      ok: true;
      result: unknown;
    }
  | {
      type: 'host.result';
      requestId: string;
      ok: false;
      error: string;
    };

export type ExportWorkerChildMessage =
  | {
      type: 'host.queryDataset';
      requestId: string;
      datasetId: string;
      query: Record<string, unknown>;
    }
  | {
      type: 'host.queryLocalTable';
      requestId: string;
      spec: ExportLocalTableSpec;
    }
  | {
      type: 'host.renderVisual';
      requestId: string;
      html: string;
      format: 'pdf' | 'png';
    }
  | {
      type: 'done';
      ok: true;
      result: WorkbenchExportResult;
    }
  | {
      type: 'done';
      ok: false;
      error: string;
      errorCode?: string;
    };
