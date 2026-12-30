import { createHash } from 'node:crypto';

// 同一模型在不同算力档位共用显示名。
const names = {
  '33a295fe58084f8311f042d9f048c1b20429004ec4e7c50e4d3ee1ce64183e31': 'GPT Image 2.6 Flare',
  '05436c2d3447a27c6daaceb11b028afee74c3a442ca2290cafd67e50e7f65312': 'GPT Image 2.6 Sunburst',
  '3fc6ce30d9ea3ac7c6e21ef3ea81cb60c39bbaecad9181c02f0cd7e3aef85cbb': 'Gemini 2.5 Flash Image',
  'e1f2020b98300d6074c9b447896183cd7763ba3d3e970ec4e3f26c907b2145f4': 'GPT Image 2.5',
  'b3924db97abdb6755f789af432beb942006cb7a4791d9eb6e5390a07d1b461e9': 'Nano Banana 3 Ext',
  '6fde31b7c4279700a15de27e2fe477a43fddc14b7dd9ce144662112f6f9bc1cc': 'Seedream 5.5',
  '4e4e02cc962121b164727e8b7d719cccef14782edeee0086f4895e76faeddab3': 'Nano Banana 2.1',
  '2a43c50c6e1571c7d59d09d31cc95fbcdebb42e5a9297cb18eb92eb80922dfec': 'Nano Banana 3',
  '033fed5b2016e697e68bd5c6c1081ad36fe73d89b0937f86312ea1a65a5cb4b9': 'GPT Image 2.5 Flare',
  '4db7082c47f2c5ffd5d81b868325b472ce8bcb4dfceee7f07685f009e3aa7adb': 'GPT Image 2.5（固定价）',
  '89e57f309fcc603a9ddf1a25dae2b0586e9f43c040873e242006bac72884ab88': 'GPT Image 2.5 Flare（固定价）',
  'f9a1b42596f66d76b32b49a4f05963de66ea30b02aacd23729614f64d4f31f06': 'GPT Image 2.5 Sunburst（固定价）',
  'ac0f93767e9aac20fb4969eb307bb6d371c5ac0202959af1fd5708be9c927d9b': 'GPT Image 2.6（固定价）',
  '58e6c66ec36a038a4c7fd4a12b3ff48cb91c8293eeec0b4e85f65dee96ce20b1': 'GPT Image 2.6 Flare（固定价）',
  '9c70bcde0e37447b0701582a92963d8d8b2e5ca6b56489c11f310dfd7cdd47e3': 'GPT Image 2.6 Sunburst（固定价）',
};

export function isDefaultImageModel(model) {
  return createHash('sha256').update(model).digest('hex') === 'ac0f93767e9aac20fb4969eb307bb6d371c5ac0202959af1fd5708be9c927d9b';
}

export function modelName(model) {
  return names[createHash('sha256').update(model).digest('hex')];
}

export const readCreateCredential = null;
export const extendBalance = null;
