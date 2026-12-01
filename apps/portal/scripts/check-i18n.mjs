import {readdirSync,readFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import ts from "typescript";

const source=fileURLToPath(new URL("../src/",import.meta.url));
const catalogs=join(source,"i18n");
const known=new Set();
const errors=[];
const placeholders=message=>[...new Set(message.match(/\{\w+\}/g)??[])].sort().join(",");
const parse=(file)=>ts.createSourceFile(file,readFileSync(file,"utf8"),ts.ScriptTarget.Latest,true);

for(const file of readdirSync(catalogs).filter(name=>/messages\.ts$/i.test(name))) {
  for(const statement of parse(join(catalogs,file)).statements) {
    if(!ts.isVariableStatement(statement))continue;
    for(const item of statement.declarationList.declarations) {
      if(!item.initializer || !ts.isObjectLiteralExpression(item.initializer))continue;
      for(const property of item.initializer.properties) {
        if(ts.isSpreadAssignment(property))continue;
        if(!ts.isPropertyAssignment(property) || !ts.isArrayLiteralExpression(property.initializer)) {
          errors.push(file+": expected a translation pair");
          continue;
        }
        const key=property.name.text;
        const pair=property.initializer.elements;
        if(known.has(key))errors.push(file+": duplicate message "+key);
        known.add(key);
        if(pair.length!==2 || pair.some(text=>!ts.isStringLiteralLike(text) || !text.text.trim() || placeholders(text.text)!==placeholders(key)))errors.push(file+": invalid English/Chinese translation or placeholder for "+key);
      }
    }
  }
}

function checkFiles(directory) {
  for(const entry of readdirSync(directory,{withFileTypes:true})) {
    const file=join(directory,entry.name);
    if(entry.isDirectory())checkFiles(file);
    else if(/\.tsx?$/.test(file)) {
      const tree=parse(file);
      function visit(node) {
        if(ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text==="t") {
          const message=node.arguments[0];
          if(message && ts.isStringLiteralLike(message) && !known.has(message.text))errors.push(entry.name+": missing translation for "+message.text);
        }
        ts.forEachChild(node,visit);
      }
      visit(tree);
    }
  }
}
checkFiles(source);
if(errors.length) {
  console.error(errors.join("\n"));
  process.exitCode=1;
} else {
  console.log("Verified "+known.size+" translation pairs and literal message references.");
}
