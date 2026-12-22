import { buildPatchData, type PatchRequest } from './planetPatchBuilder';

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<PatchRequest>) => void) | null;
  postMessage: (message: unknown, transfer: Transferable[]) => void;
}

const workerScope = self as unknown as WorkerScopeLike;

workerScope.onmessage = (event: MessageEvent<PatchRequest>) => {
  const result = buildPatchData(event.data);
  workerScope.postMessage(result, [
    result.center.buffer,
    result.positions.buffer,
    result.normals.buffer,
    result.colors.buffer,
    result.uvs.buffer,
    result.indices.buffer,
  ]);
};
