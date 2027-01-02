const { createJiti } = require("jiti");
const { wrapCompatModule } = require("./compat-proxy.cjs");

const jiti = createJiti(__filename);
const impl = jiti("./extension-tui-stub.ts");

module.exports = wrapCompatModule(impl);
