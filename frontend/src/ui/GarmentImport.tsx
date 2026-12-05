import { useRef, useState } from 'react';
import {
  catalog,
  descriptor,
  finishes,
  itemById,
  patterns,
  silhouettes,
  type CatalogItem,
  type WardrobeItem,
} from '../studio/contracts';
import { photoJpeg, validateGlb } from '../studio/importFiles';
import { newImportId } from '../studio/sessionWardrobe';
import { Icon } from './Icons';

type Props = {
  live: boolean;
  cameraOn: boolean;
  capture: () => string | null;
  onDone: () => void;
  photo: (data: string) => Promise<CatalogItem>;
  model: (item: WardrobeItem, blob: Blob) => Promise<CatalogItem>;
};

export function GarmentImport({ live, cameraOn, capture, onDone, photo, model }: Props) {
  const [mode, setMode] = useState<'photo' | 'glb'>('photo'),
    [image, setImage] = useState('');
  const [sample, setSample] = useState(false);
  const [file, setFile] = useState<File | null>(null),
    [name, setName] = useState(''),
    [template, setTemplate] = useState('white-shirt');
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState(''),
    [error, setError] = useState('');
  const photoFile = useRef<HTMLInputElement>(null),
    glbFile = useRef<HTMLInputElement>(null),
    reading = useRef(0);
  const base = itemById.get(template)!;
  function tab(next: 'photo' | 'glb') {
    reading.current++;
    setMode(next);
    setError('');
    setStatus('');
  }
  async function readPhoto(source?: File | Promise<File>, isSample = false) {
    if (!source) return;
    const id = ++reading.current;
    setError('');
    setImage('');
    setSample(false);
    setStatus('Preparing photo…');
    try {
      const url = await photoJpeg(await source);
      if (id === reading.current) {
        setImage(url);
        setSample(isSample);
      }
    } catch (e) {
      if (id === reading.current)
        setError(e instanceof Error ? e.message : 'Unable to open this photo.');
    } finally {
      if (id === reading.current) setStatus('');
    }
  }
  async function samplePhoto() {
    const response = await fetch('/samples/burgundy-check-shirt.jpg');
    if (!response.ok) throw new Error('The sample photo could not be loaded.');
    return new File([await response.blob()], 'burgundy-check-shirt.jpg', { type: 'image/jpeg' });
  }
  async function submit() {
    if (busy || !live) return;
    setBusy(true);
    setError('');
    try {
      if (mode === 'photo') {
        if (!image) throw new Error('Choose a garment photo first.');
        setStatus('Gemini is reading the garment…');
        await photo(image.slice(image.indexOf(',') + 1));
      } else {
        if (!file) throw new Error('Choose a GLB first.');
        if (file.size > 8 * 1024 * 1024) throw new Error('Choose a GLB up to 8 MB.');
        setStatus('Checking the mesh and rig…');
        validateGlb(await file.arrayBuffer(), base.slot);
        const item: WardrobeItem = {
          ...base,
          id: newImportId(),
          name: (name.trim() || 'Imported model').slice(0, 50),
          origin: 'glb',
          templateId: base.id,
          material: 'Original GLB material',
          color: 'Original',
          pattern: 'solid',
          finish: 'matte',
          silhouette: 'regular',
        };
        const modelUrl = URL.createObjectURL(file);
        try {
          const [{ Box3 }, { loadWearablePreview, disposeWearablePreview }] = await Promise.all([
            import('three'),
            import('../ar/wardrobe3d'),
          ]);
          const preview = await loadWearablePreview({ ...item, modelUrl });
          try {
            const box = new Box3().setFromObject(preview, true);
            if (
              box.isEmpty() ||
              ![...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite)
            )
              throw new Error('The default scene has no usable geometry.');
          } finally {
            disposeWearablePreview(preview);
          }
        } catch {
          throw new Error(
            'This GLB could not be opened. Check its geometry, embedded materials and default scene.',
          );
        } finally {
          URL.revokeObjectURL(modelUrl);
        }
        await model(item, file);
      }
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The import could not finish.');
      setStatus('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="import-form">
      <div className="import-tabs" role="group" aria-label="Import method">
        <button
          type="button"
          aria-pressed={mode === 'photo'}
          onClick={() => tab('photo')}
          disabled={busy}
        >
          <Icon name="camera" size={16} />
          Garment photo
        </button>
        <button
          type="button"
          aria-pressed={mode === 'glb'}
          onClick={() => tab('glb')}
          disabled={busy}
        >
          <Icon name="cube" size={16} />
          3D model
        </button>
      </div>
      {mode === 'photo' ? (
        <>
          <p>
            Gemini reads the garment’s color, pattern and cut. Chroma applies that appearance to a
            fitted 3D template.
          </p>
          <div className="reference-preview">
            {image ? (
              <>
                <img
                  src={image}
                  alt={
                    sample
                      ? 'Synthetic sample of a burgundy checked shirt'
                      : 'Garment reference to share with Gemini'
                  }
                />
                {sample && <span className="reference-caption">Synthetic sample photo</span>}
              </>
            ) : (
              <div>
                <Icon name="camera" size={32} />
                <strong>Frame one garment</strong>
                <small>Keep the fabric and neckline in view.</small>
              </div>
            )}
          </div>
          <div className="import-file-actions">
            <button
              type="button"
              onClick={() => {
                reading.current++;
                const frame = cameraOn ? capture() : null;
                setError(frame ? '' : 'Turn on the camera and wait for a clear frame.');
                setSample(false);
                setImage(frame || '');
                setStatus('');
              }}
              disabled={!cameraOn || busy}
            >
              <Icon name="camera" size={15} />
              Use camera frame
            </button>
            <button type="button" disabled={busy} onClick={() => photoFile.current?.click()}>
              <Icon name="upload" size={15} />
              Choose photo
            </button>
          </div>
          <input
            ref={photoFile}
            className="visually-hidden"
            type="file"
            aria-label="Garment photo"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              void readPhoto(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="sample-photo-link"
            disabled={busy}
            onClick={() => void readPhoto(samplePhoto(), true)}
          >
            Use a synthetic sample photo
          </button>
          <small className="import-note">
            Only the selected photo is sent for this import. The wearable stays in this session.
          </small>
        </>
      ) : (
        <>
          <p>
            Bring a self-contained GLB with embedded materials. Choose the template whose anchor and
            rig your model matches.
          </p>
          <label className="import-field">
            Compatible template
            <select value={template} disabled={busy} onChange={(e) => setTemplate(e.target.value)}>
              {catalog.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </label>
          <a
            className="template-download"
            href={'/wardrobe/' + base.id + '.glb'}
            download={base.id + '.glb'}
          >
            <Icon name="download" size={14} />
            Download compatible template
          </a>
          <button className="glb-file" disabled={busy} onClick={() => glbFile.current?.click()}>
            <Icon name="cube" size={28} />
            {file ? file.name : 'Choose a .glb file'}
            <small>Self-contained GLB 2.0 · up to 8 MB</small>
          </button>
          <input
            ref={glbFile}
            className="visually-hidden"
            type="file"
            aria-label="Compatible GLB file"
            accept=".glb,model/gltf-binary"
            onChange={(e) => {
              const selected = e.target.files?.[0];
              if (selected) {
                setFile(selected);
                setName(
                  selected.name
                    .replace(/\.glb$/i, '')
                    .replace(/[-_]/g, ' ')
                    .slice(0, 50),
                );
                setError('');
              }
              e.target.value = '';
            }}
          />
          {file && (
            <label className="import-field">
              Wardrobe name
              <input
                maxLength={50}
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <small className="import-note">
            Model geometry and embedded textures stay in your browser. Only its catalog description
            is shared.
          </small>
        </>
      )}
      {error && (
        <p className="import-error" role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="import-status" role="status">
          {status}
        </p>
      )}
      <button
        className="primary-action"
        disabled={busy || !live || (mode === 'photo' ? !image : !file)}
        onClick={() => void submit()}
      >
        {busy ? 'Importing…' : mode === 'photo' ? 'Interpret photo with Gemini' : 'Add 3D model'}{' '}
        <Icon name="arrow" size={16} />
      </button>
    </div>
  );
}

export function AppearanceEditor({
  item,
  save,
  onDone,
}: {
  item: CatalogItem;
  save: (item: WardrobeItem) => Promise<CatalogItem>;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState(() => descriptor(item)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <form
      className="import-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await save(draft);
          onDone();
        } catch (ex) {
          setError(ex instanceof Error ? ex.message : 'Unable to update appearance.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>
        Adjust the appearance of {item.name.toLowerCase()} on its fitted{' '}
        {itemById.get(item.templateId!)?.name.toLowerCase()} mesh.
      </p>
      <label className="import-field">
        Fabric color
        <div className="import-color">
          <input
            type="color"
            value={draft.hex}
            onChange={(e) =>
              setDraft({ ...draft, hex: e.target.value.toUpperCase(), color: 'Custom' })
            }
          />
          <span>{draft.hex}</span>
        </div>
      </label>
      {draft.pattern !== 'solid' && (
        <label className="import-field">
          Pattern color
          <div className="import-color">
            <input
              aria-label="Pattern color"
              type="color"
              value={draft.secondaryHex || '#E7DECD'}
              onChange={(e) => setDraft({ ...draft, secondaryHex: e.target.value.toUpperCase() })}
            />
            <span>{draft.secondaryHex || 'Automatic'}</span>
          </div>
        </label>
      )}
      <div className="import-settings">
        {(['pattern', 'finish', 'silhouette'] as const).map((k) => (
          <label key={k} className="import-field">
            {k}
            <select
              aria-label={k[0].toUpperCase() + k.slice(1)}
              value={draft[k] || 'regular'}
              onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
            >
              {(k === 'pattern' ? patterns : k === 'finish' ? finishes : silhouettes).map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {error && (
        <p className="import-error" role="alert">
          {error}
        </p>
      )}
      <button className="primary-action" disabled={busy}>
        {busy ? 'Updating…' : 'Update garment'} <Icon name="arrow" size={16} />
      </button>
    </form>
  );
}
