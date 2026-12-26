import { useState } from 'react';
import { musicbrainz } from './musicbrainz';
import { discogs } from './gateway';
import { errorMessage } from '../library/gateway';

export function SourceLink({ id, button = false }: { id: number | string; button?: boolean }) {
  const [error, setError] = useState('');
  const mb = typeof id === 'string';
  return <><a className={`source-attribution${button ? ' source-button' : ''}`}  href={mb ? 'https://musicbrainz.org/release/' + id : `https://www.discogs.com/release/${id}`} onClick={event => {
    event.preventDefault(); void (mb ? musicbrainz.openRelease(id) : discogs.openRelease(id)).catch(cause => setError(errorMessage(cause)));
  }}>Data provided by {mb ? 'MusicBrainz' : 'Discogs'}.</a>{error && <p className="form-error" role="alert">{error}</p>}</>;
}
