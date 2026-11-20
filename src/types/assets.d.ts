// Vite asset imports: `import url from './file?url'` gives the URL of the built file.
declare module '*?url' {
  const url: string;
  export default url;
}
