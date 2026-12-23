import { createHash } from 'node:crypto';

// 同一模型在不同算力档位共用显示名。
const names = {
  '3ea9a48b72ad8178de0be334624c36ebd043dd83d4c74fbabd8614bbe3d9f35e': 'H3',
  'c3719136aef5a79611c935f46643503e3d9009f1a9992dd9d5bb0748cad24ac8': 'Grok Imagine 1.5',
  'f17db46853654d3278b7acd4093e75ad646ebbdc98244e3a95dae55f1feaa1e3': 'Seedance 2.0 Mini',
  'e8f902723ae51323d461cda2b7defa18dcb78652fc68fc58fc1e12e362e689ba': 'Muse Video 2',
  '40ea1e73203ab49b2c7f2fcfd27a243b22e3094013dec657f651275d9668074d': 'Gemini Omni 1.2 Flash',
  '840b23766e30a74c61ec8ae837f98ca3a631989398e7bb2ca1a57175560bb9b9': 'Wan 3.0',
  '733358c44cc0c44bf7babe9241ad00c281d986a0083d891bdebe9deb3e61405b': 'Seedance 2.0 Fast',
  '2d1a3da506c94bfaa4ecfb8f427f086d5b00ecbd435df6293b6f4d7abe96a736': 'Seedance 2.0 Fast（按条）',
  'c7d550cdcd47bf61b1390fdd4c5f8a834418db4657ef6da320bf5ab0aadf834f': 'Seedance 2.5（按秒）',
  '7c3b63e45017c191a48fcc1f4a6b61ca18672bb0bb3553a58da73b8d1bd6af26': 'Seedance 2.5 Standard',
  'dc3d4812fdf2c0a63751470e2f6133173e8476bd1212012131b70532bdf71048': 'Seedance 2.0',
  'ec83db87ed6091759d7629995402107fbc60870a50d5c38d16834e3a618f0fd8': 'Seedance 2.5',
};

export function modelName(model) {
  return names[createHash('sha256').update(model).digest('hex')];
}

export const readCreateCredential = null;
export const extendBalance = null;
