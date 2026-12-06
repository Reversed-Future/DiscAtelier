/// <reference types="vite/client" />
export const previewEnhancement = import.meta.env.MODE === 'release' || import.meta.env.VITE_RIFE_PREVIEW === '1';
