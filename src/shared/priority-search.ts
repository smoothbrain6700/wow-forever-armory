export interface PrioritySearchFields {
  itemName: string;
  sourceNames: string[];
  places: string[];
}

export function matchesPrioritySearch(query: string, fields: PrioritySearchFields): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystacks = [fields.itemName, ...fields.sourceNames, ...fields.places];
  return haystacks.some((value) => value.toLowerCase().includes(needle));
}
