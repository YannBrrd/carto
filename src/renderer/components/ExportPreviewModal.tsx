import React, { useEffect, useState } from 'react';

interface ExportPreviewModalProps {
  // The SVG of the export, as generateSVG wrote it
  svg: string;
  onClose: () => void;
}

/**
 * Preview of the export: the SVG every map export is made from, shown alone.
 * Fitted to the window, or at its own size with scrolling (a click on the image switches)
 */
export const ExportPreviewModal: React.FC<ExportPreviewModalProps> = ({ svg, onClose }) => {
  const [fitted, setFitted] = useState(true);
  // Created and revoked by the same effect: React runs effects twice in strict mode, and a URL
  // made outside would be revoked by the first cleanup and shown broken
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const created = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [svg]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-overlay">
      <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="export-preview-title"
        style={{ width: '95vw', maxWidth: '95vw', height: '92vh', maxHeight: '92vh' }}>
        <h2 id="export-preview-title">Aperçu avant export</h2>
        <div className="modal-body" style={{ padding: 0, overflow: 'auto', display: 'flex', minHeight: 0, background: '#6b7280' }}>
          {url && <img
            src={url}
            alt="Carte telle qu'elle sera exportée"
            onClick={() => setFitted(!fitted)}
            style={{
              margin: 'auto', background: 'white', cursor: fitted ? 'zoom-in' : 'zoom-out',
              ...(fitted ? { maxWidth: '100%', maxHeight: '100%' } : {}),
            }}
          />}
        </div>
        <div className="modal-footer">
          <button type="button" className="secondary" onClick={() => setFitted(!fitted)}>
            {fitted ? 'Taille réelle' : 'Ajuster à la fenêtre'}
          </button>
          <button type="button" onClick={onClose} autoFocus>Fermer</button>
        </div>
      </div>
    </div>
  );
};
