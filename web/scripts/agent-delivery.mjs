import { parseArgs } from 'node:util';
import { prepareDelivery, submitDelivery } from './delivery-submit.mjs';

async function run() {
  const { values } = parseArgs({ options: {
    check: { type: 'boolean' }, recall: { type: 'string' }, submit: { type: 'boolean' }, target: { type: 'string' }, workspace: { type: 'string' },
    'update-copy': { type: 'string' }, 'file-id': { type: 'string' }, 'previous-copy': { type: 'string' },
    platform: { type: 'string' }, ratio: { type: 'string' },
  } });
  if (values.check && (values.submit || values.recall !== undefined || values['update-copy'] !== undefined))
    return { error: '只读查重不能与提交、修改或撤回同时使用' };
  if (values.recall !== undefined) {
    if (!values.submit || Object.keys(values).some(k => !['recall','target','workspace','file-id','submit'].includes(k)))
      return { error: '撤回请单独使用 --submit --target 任务编号 --recall 作品序号 --file-id 当前文件ID' };
    return submitDelivery({ target: values.target, workspace: values.workspace,
      check: { type: 'boolean' }, recall: { no: Number(values.recall), file: values['file-id'] } });
  }
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += chunk;
  const videos = await prepareDelivery(JSON.parse(text), values);
  if (values.check) return submitDelivery({ videos, checkOnly: true, target: values.target, workspace: values.workspace });
  if (!values.submit) return { preview: videos };
  const update = ['update-copy', 'file-id', 'previous-copy'].some(option => values[option] !== undefined)
    ? { no: Number(values['update-copy']), file: values['file-id'], previousCopy: values['previous-copy'] }
    : undefined;
  return submitDelivery({ videos, update, target: values.target, workspace: values.workspace });
}

try {
  const result = await run();
  console.log(JSON.stringify(result, null, 2));
  if (result.error) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof RangeError ? error.message : '无法读取清单或交付资料，请检查输入和成片目录');
  process.exitCode = 1;
}
