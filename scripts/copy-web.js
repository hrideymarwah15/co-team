const fs = require('fs');
const path = require('path');

function copyFolderSync(from, to) {
    if (!fs.existsSync(from)) return;
    if (!fs.existsSync(to)) {
        fs.mkdirSync(to, { recursive: true });
    }
    fs.readdirSync(from).forEach(element => {
        const stat = fs.lstatSync(path.join(from, element));
        if (stat.isFile()) {
            fs.copyFileSync(path.join(from, element), path.join(to, element));
        } else if (stat.isDirectory()) {
            copyFolderSync(path.join(from, element), path.join(to, element));
        }
    });
}

const srcWeb = path.join(__dirname, '../src/web');
const outWeb = path.join(__dirname, '../out/web');

console.log(`Copying web assets from ${srcWeb} to ${outWeb}...`);
copyFolderSync(srcWeb, outWeb);
console.log('Web assets copied successfully.');
