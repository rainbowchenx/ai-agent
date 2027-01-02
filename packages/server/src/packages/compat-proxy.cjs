function wrapCompatModule(impl) {
  const target = impl && typeof impl === "object" ? impl : {};
  return new Proxy(target, {
    get(object, key) {
      if (typeof key === "symbol") {
        return object[key];
      }
      if (key === "then" || key === "catch" || key === "finally") {
        return undefined;
      }
      if (key in object) {
        return object[key];
      }
      if (key === "__esModule") {
        return true;
      }
      if (key === "default") {
        return object.default ?? object;
      }
      return function stub() {
        return undefined;
      };
    },
    has() {
      return true;
    },
    getOwnPropertyDescriptor(object, key) {
      if (typeof key === "symbol") {
        return Reflect.getOwnPropertyDescriptor(object, key);
      }
      const value =
        key in object
          ? object[key]
          : key === "__esModule"
            ? true
            : function stub() {
                return undefined;
              };
      return { configurable: true, enumerable: true, value };
    },
  });
}

module.exports = { wrapCompatModule };
