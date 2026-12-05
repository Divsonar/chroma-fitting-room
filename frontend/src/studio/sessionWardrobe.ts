import { catalog, descriptor, finishes, itemById, patterns, silhouettes } from './contracts';
import type { CatalogItem, StudioClientMessage, WardrobeItem } from './contracts';

type Pending = {
  resolve: (item: CatalogItem) => void;
  reject: (error: Error) => void;
  timer: number;
  modelUrl?: string;
};
export const importLimit = 8;
export const newImportId = () => 'import-' + crypto.randomUUID().replaceAll('-', '');
const baseItems = new Map(catalog.map((item) => [item.id, item]));

function valid(item: WardrobeItem) {
  const base = item && baseItems.get(item.templateId);
  return (
    !!base &&
    /^import-[a-z0-9-]{6,48}$/.test(item.id) &&
    base.slot === item.slot &&
    base.anchor === item.anchor &&
    ['photo', 'glb'].includes(item.origin) &&
    /^#[a-f0-9]{6}$/i.test(item.hex) &&
    patterns.includes(item.pattern) &&
    finishes.includes(item.finish) &&
    (!item.silhouette || silhouettes.includes(item.silhouette)) &&
    (item.secondaryHex === undefined || /^#[a-f0-9]{6}$/i.test(item.secondaryHex)) &&
    [item.name, item.color, item.material].every(
      (s) => typeof s === 'string' && s.length > 0 && s.length <= 100,
    )
  );
}

export class SessionWardrobe {
  private items = new Map<string, CatalogItem>();
  private pending = new Map<string, Pending>();
  constructor(
    private send: (msg: StudioClientMessage) => void,
    private changed: (notice: string) => void,
  ) {}
  list = () => Array.from(this.items.values());
  sync = () => this.list().map(descriptor);

  private request(message: Extract<StudioClientMessage, { requestId: string }>, modelUrl?: string) {
    return new Promise<CatalogItem>((resolve, reject) => {
      const timer = window.setTimeout(
        () => this.fail(message.requestId, 'The import timed out. Please try again.'),
        35000,
      );
      this.pending.set(message.requestId, { resolve, reject, modelUrl, timer });
      try {
        this.send(message);
      } catch {
        this.fail(message.requestId, 'The studio connection closed.');
      }
    });
  }
  photo(data: string) {
    if (this.items.size >= importLimit)
      return Promise.reject(new Error('This session already has eight imported pieces.'));
    return this.request({ type: 'wardrobe_photo', requestId: crypto.randomUUID(), data });
  }
  glb(item: WardrobeItem, blob: Blob) {
    if (this.items.size >= importLimit)
      return Promise.reject(new Error('This session already has eight imported pieces.'));
    return this.request(
      { type: 'wardrobe_register', requestId: crypto.randomUUID(), item: descriptor(item) },
      URL.createObjectURL(blob),
    );
  }
  edit(item: WardrobeItem) {
    return this.request({
      type: 'wardrobe_update',
      requestId: crypto.randomUUID(),
      item: descriptor(item),
    });
  }
  accept(wire: WardrobeItem, requestId?: string) {
    if (!valid(wire)) {
      this.fail(requestId, 'The stylist returned an unsupported garment.');
      return;
    }
    const pending = requestId ? this.pending.get(requestId) : undefined;
    const previous = this.items.get(wire.id);
    const modelUrl = pending?.modelUrl || previous?.modelUrl;
    if (wire.origin === 'glb' && !modelUrl) {
      this.fail(requestId, 'Reimport this GLB on the device that holds its file.');
      return;
    }
    if (!previous && this.items.size >= importLimit) {
      this.fail(requestId, 'The session wardrobe is full.');
      return;
    }
    const item = { ...descriptor(wire), modelUrl };
    this.items.set(item.id, item);
    itemById.set(item.id, item);
    if (pending && requestId) {
      window.clearTimeout(pending.timer);
      this.pending.delete(requestId);
      pending.resolve(item);
    }
    this.changed(previous ? item.name + ' updated.' : item.name + ' added to your wardrobe.');
  }
  preview(id: string, expected: CatalogItem, url: string) {
    if (this.items.get(id) !== expected) return;
    const item = { ...expected, previewUrl: url };
    this.items.set(id, item);
    itemById.set(id, item);
    this.changed('');
  }
  fail(requestId: string | undefined, message: string) {
    const pending = requestId ? this.pending.get(requestId) : undefined;
    if (pending && requestId) {
      window.clearTimeout(pending.timer);
      this.pending.delete(requestId);
      if (pending.modelUrl) URL.revokeObjectURL(pending.modelUrl);
      pending.reject(new Error(message));
    }
    this.changed(message);
  }
  disconnect() {
    for (const id of this.pending.keys())
      this.fail(id, 'The connection changed during import. Try again after reconnecting.');
  }
  clear() {
    this.disconnect();
    for (const item of this.items.values()) {
      if (item.modelUrl) URL.revokeObjectURL(item.modelUrl);
      itemById.delete(item.id);
    }
    this.items.clear();
  }
}
