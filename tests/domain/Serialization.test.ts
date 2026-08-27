import { serialize, deserialize } from '../../src/domain/Serialization';

describe('Serialization', () => {
  it('serializes and deserializes preserving schema_version', () => {
    const original = { id: 'task_1', schema_version: "1.0.0", customField: 'test' };
    const json = serialize(original);
    const result = deserialize<any>(json);
    expect(result.schema_version).toBe("1.0.0");
    expect(result.customField).toBe('test');
  });

  it('throws on missing schema_version', () => {
    const json = JSON.stringify({ id: 'task_1' });
    expect(() => deserialize(json)).toThrow('Missing schema_version');
  });
});
