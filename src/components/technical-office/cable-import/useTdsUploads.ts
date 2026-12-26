/** Sends TDS PDFs to one import, one after another: a progress count, and the ones that failed kept to be sent again. `send` answers how many failed. R13-14.2. */
import { useCallback, useRef, useState } from 'react';
import { cableImportApi } from '../../../services/cableImportApiService';
import { fileToBase64 } from '../../../services/rfqIntakeApiService';
import { flowErrorMessage } from '../../../services/quotationFlowApiService';
import { TDS_MAX_BYTES } from '../../../domain/cableLibrary/tdsFileMatch';

export interface TdsUploadState {
  batchId: string;
  done: number;
  total: number;
  running: boolean;
  failed: Array<{ file: File; why: string }>;
}

export function useTdsUploads(token: string, onSent: () => Promise<void>) {
  const [state, setState] = useState<TdsUploadState | null>(null);
  const running = useRef(false);

  const send = useCallback(async (batchId: string, files: File[]): Promise<number> => {
    if (running.current || files.length === 0) return 0;
    running.current = true;
    const failed: TdsUploadState['failed'] = [];
    const at = (done: number, going: boolean) => setState({ batchId, done, total: files.length, running: going, failed: [...failed] });
    at(0, true);
    for (const [i, file] of files.entries()) {
      try {
        if (file.size > TDS_MAX_BYTES) throw new Error(`${file.name} is larger than 10 MB.`);
        await cableImportApi.addTds(token, batchId, { fileName: file.name, contentBase64: await fileToBase64(file) });
      } catch (e) {
        failed.push({ file, why: flowErrorMessage(e, 'It was not sent.') });
      }
      at(i + 1, true);
    }
    await onSent();
    running.current = false;
    at(files.length, false);
    return failed.length;
  }, [token, onSent]);

  const retry = useCallback(() => (state ? send(state.batchId, state.failed.map((f) => f.file)) : Promise.resolve(0)), [state, send]);

  return { state, running: Boolean(state?.running), send, retry };
}

export type TdsUploads = ReturnType<typeof useTdsUploads>;
