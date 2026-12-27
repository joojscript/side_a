require('./rt/electron-rt');
const { contextBridge } = require('electron');

const prefix = '--side-a-config=';
const encoded = process.argv.find(argument => argument.startsWith(prefix))?.slice(prefix.length);
if (encoded) {
  try {
    const config = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    contextBridge.exposeInMainWorld('__SIDE_A_CONFIG__', config);
  } catch (error) {
    console.error('Could not inject Side A configuration', error);
  }
}
