/** The rows of characters on the order page, top to bottom. Six fit across, and the last row has no title. A character in no row, like the pig, cannot be ordered. */
export const ACROSS = 6;
export const SETS: { title?: string; ids: string[] }[] = [
  { title: 'Pets and farm', ids: ['cat', 'dog', 'bunny', 'chick', 'frog'] },
  { title: 'Forest', ids: ['fox', 'bear', 'hedgehog', 'ladybug', 'snake'] },
  { title: 'Safari and jungle', ids: ['lion', 'elephant', 'giraffe', 'cheetah', 'panda'] },
  { title: 'Ocean', ids: ['shark', 'dolphin', 'whale', 'octopus', 'turtle'] },
  { title: 'Storybook', ids: ['unicorn', 'dino', 'robot', 'wizard', 'knight'] },
  { ids: ['professor', 'girl', 'axolotl', 'dragon'] },
];
