/** Splits a list, to keep bulk inserts under PostgreSQL's 65,535 parameters. */
export function chunkList<Entry>(fullList: Entry[], chunkSize: number): Entry[][] {
  const chunks: Entry[][] = [];

  for (let startIndex = 0; startIndex < fullList.length; startIndex += chunkSize) {
    chunks.push(fullList.slice(startIndex, startIndex + chunkSize));
  }

  return chunks;
}
