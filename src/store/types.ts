export interface CacheStatus {
  cacheDir: string;
  pageCount: number;
  indexedChunkCount: number;
  lastIndexSync?: Date;
  lastContentRefresh?: Date;
}
