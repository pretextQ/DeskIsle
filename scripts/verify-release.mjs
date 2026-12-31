import fs from 'node:fs';
import path from 'node:path';

const { productName, version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'v' + version) {
  throw new Error(`发布标签 ${process.env.GITHUB_REF_NAME} 与应用版本 v${version} 不一致`);
}
const folder = process.argv[2];
if (folder) {
  const expected = ['portable.exe', 'Setup.exe', 'win-x64.zip'].map(suffix => `${productName}-${version}-${suffix}`);
  for (const name of expected) {
    const file = fs.statSync(path.join(folder, name), { throwIfNoEntry: false });
    if (!file?.isFile() || !file.size) throw new Error('缺少有效的发布文件 ' + name);
  }
  for (const name of fs.readdirSync(folder)) {
    if (name.startsWith(productName + '-') && /\.(exe|zip)$/i.test(name) && !expected.includes(name)) {
      throw new Error('发现非当前版本的发布文件 ' + name);
    }
  }
}
