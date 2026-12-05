import {lazy, Suspense} from 'react';
import GenerativeMirror from '../generative/GenerativeMirror';

const LegacyStudio = lazy(() => import('./LegacyStudio'));

export default function Mirror() {
  if (new URLSearchParams(location.search).get('studio') === '3d') {
    return <Suspense fallback={<main aria-busy="true">Opening the 3D studio…</main>}><LegacyStudio/></Suspense>;
  }
  return <GenerativeMirror/>;
}
