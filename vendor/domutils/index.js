// domutils 4 fixes several slow paths on hostile pages, but no longer passes on these checks from domhandler.
export * from "domutils-patched";
export { hasChildren, isCDATA, isComment, isDocument, isTag, isText } from "domhandler";
