// phone.ui_tree full: the colour of an area from the phone's JPEG (a wrong reader would name wrong colours without a sound),
// and which lines the fuller list adds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colours } from '../../../src/runtime/phone/fuller.ts';
import { renderDump, type PhoneNode } from '../../../src/runtime/phone/uiautomator.ts';

// 90×58, quality 85 (Windows' own encoder): red left, blue top right, white with black dots below it
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAUEBAQEAwUEBAQGBQUGCA0ICAcHCBALDAkNExAUExIQEhIUFx0ZFBYcFhISGiMaHB4fISEhFBkkJyQgJh0gISD/2wBDAQUGBggHCA8ICA8gFRIVICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICD/wAARCAA6AFoDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDgqKKK+MP6VCiiigAqWoqlr9L4G/5iP+3P/bj8T8Uv+YT/ALif+2BRRRX6WfiYUUUUAFFFFAEVFFFfzSf2wFFFFABUtRVLX6XwN/zEf9uf+3H4n4pf8wn/AHE/9sCiiiv0s/EwooooAKKKKAIqKKK/mk/tgKKKKACvvu9k1WPf/Z1laXGLeVl+0XLQ5mG3ykOI3wjZfc/JXAwr5O34Er7v1v8As7979u/tX/kH3W77B9q/1X7vzMeR/wAtvu+Xj979/wAv+OvZyz7fy/U/NOOP+Yf/ALe/9tLnmar9s2/YrT7N9o2+Z9pbf5PlZ37fLxv835Nm7Gz592f3dQxz6+YYzLpmnrKY7cuq3zsFdnIuFB8kZCLgocAyHgiIfNUP/Eu/tf8A5ivn/wBof9PXk+b9l/79+T5f/bLzf+m1Urf+xfsdv5f/AAkHl/Z9P2eZ/aG/Z5p8ndu+bfuz52759mPP+TFe0fmppyT6+IZDFpmntKI7gorXzqGdXAt1J8k4DrkucExngCUfNU3mar9s2/YrT7N9o2+Z9pbf5PlZ37fLxv8AN+TZuxs+fdn93WNcf2L9jufM/wCEg8v7PqG/y/7Q37PNHnbdvzb92PJ2/Psz5HyZq7/xLv7X/wCYr5/9of8AT15Pm/Zf+/fk+X/2y83/AKbUAXLKTVZNv9o2Vpb5t4mb7PctNiY7vNQZjTKLhNr8FsnKpgbrtY2if2d+6+w/2r/yD7Xb9v8AtX+q/eeXnz/+W33vMz+9+55n8FbNAH570UUV8Yf0qFFFFABX33ex6rJv/s69tLfNvKq/aLZpsTHb5TnEiZRcPuTgtkYZMHd8CV+hFezln2/l+p+accf8w/8A29/7aUvL1X7Zu+22n2b7Ru8v7M2/yfKxs3eZjf5vz79uNnybc/vKhjg18QxiXU9PaUR24dlsXUM6uTcMB5xwHXAQZJjPJMo+WtOivaPzUzJINfMMgi1PT1lMdwEZrF2Cuzg27EecMhFyHGQZDyDEPlqby9V+2bvttp9m+0bvL+zNv8nysbN3mY3+b8+/bjZ8m3P7yrtFAFKyj1WPb/aN7aXGLeJW+z2zQ5mG7zXGZHwjZTanJXByz5G27RRQB//Z', 'base64');

test('the rough colour of a rectangle, from a JPEG half the size of the screen', () => {
  const colour = colours({ data: JPEG, scale: 2 })!;
  assert.equal(colour([0, 0, 80, 116]), '#d22');
  assert.equal(colour([80, 0, 180, 64]), '#26c');
  assert.equal(colour([96, 80, 180, 112]), '#fff');
  assert.equal(colour([400, 400, 500, 500]), undefined);
  assert.equal(colours({ data: JPEG, scale: 2, off: true }), undefined);
});

test('the fuller list adds bare pictures and areas with size and colour, not the boxes around others', () => {
  const nodes: PhoneNode[] = [
    { index: 0, depth: 0, parent: -1, cls: 'FrameLayout', bounds: [0, 0, 180, 116] },
    { index: 1, depth: 1, parent: 0, cls: 'ImageView', bounds: [0, 0, 80, 116] },
    { index: 2, depth: 1, parent: 0, cls: 'View', bounds: [80, 0, 180, 64] },
  ];
  assert.equal(renderDump(nodes).text, '');
  assert.equal(renderDump(nodes, 500, { colour: colours({ data: JPEG, scale: 2 }) }).text, '- ImageView @40,58 80×116 ~#d22\n- View @130,32 100×64 ~#26c');
});
