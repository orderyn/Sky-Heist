const list = new Intl.ListFormat('en');

/** Writes names out in a sentence, as in "An, Binh, and Chi". */
export const namesOf = (people: { name: string }[]) => list.format(people.map(({ name }) => name));
