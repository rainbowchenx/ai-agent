export class Text {
  text: string;
  constructor(text = "") {
    this.text = text;
  }
}

export class Box {
  children: unknown[];
  constructor(children: unknown[] = []) {
    this.children = children;
  }
}

export class Spacer {
  size: number;
  constructor(size = 1) {
    this.size = size;
  }
}

export class Container {
  children: unknown[];
  constructor(children: unknown[] = []) {
    this.children = children;
  }
}

export class Markdown {
  text: string;
  constructor(text = "") {
    this.text = text;
  }
}

export class VStack {
  children: unknown[];
  constructor(children: unknown[] = []) {
    this.children = children;
  }
}

export class HStack {
  children: unknown[];
  constructor(children: unknown[] = []) {
    this.children = children;
  }
}

export const Key = {
  enter: "enter",
  escape: "escape",
  up: "up",
  down: "down",
};

export default {
  Text,
  Box,
  Spacer,
  Container,
  Markdown,
  VStack,
  HStack,
  Key,
};
