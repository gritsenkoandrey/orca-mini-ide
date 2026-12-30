import { assert, test } from 'orca/testing'
import { codeOnly, declarationsOf, docAbove, foldRanges, outline, signatureAt, wordAt, isTypePosition } from './csharp'

const source = `using UnityEngine;

namespace Game.Player
{
    /// <summary>{ not a brace }</summary>
    [RequireComponent(typeof(Rigidbody))]
    public class PlayerController : MonoBehaviour, IDamageable
    {
        private const float MaxSpeed = 12.5f;
        [SerializeField] private float speed = 5f;
        public event System.Action Died;
        private readonly List<Coin> _coins = new();
        private Dictionary<string, int[]> _map, _other;

        public int Coins => _coins.Count;
        public bool Alive { get; private set; } = true;

        public PlayerController() { }

        private void Awake()
        {
            var x = "}{";
            if (x == null) { return; }
            void Local() { }
        }

        public async Task<(int a, string b)> LoadAsync<T>(T arg) where T : class
        {
        }

        private void Stop() => _body.velocity = Vector3.zero;
        string IDamageable.Name() => name;
    }

    public interface IDamageable
    {
        void TakeDamage(int amount);
        int Health { get; }
    }

    public enum State { Idle, Run = 2, Dead }

    public record struct Point(int X, int Y);
}`.split('\n')

test('codeOnly blanks comments, strings and chars but keeps columns', () => {
  const lines = ['var s = "a{b}" + @"c""d"; // }', "char c = '{'; /* { */ x", '@"multi', 'line}" y']
  const code = codeOnly(lines)
  code.forEach((l, i) => assert.equal(l.length, lines[i].length))
  assert.ok(!code[0].includes('{') && !code[0].includes('}'))
  assert.match(code[1], /x$/)
  assert.ok(!code[1].includes('{'))
  assert.equal(code[3].trim(), '" y')
})

test('outline lists types and members, not locals or statements', () => {
  const names = outline(source).map((s) => `${s.kind}:${s.name}@${s.line}`)
  assert.deepEqual(names, [
    'namespace:Game.Player@3',
    'class:PlayerController@7',
    'field:MaxSpeed@9',
    'field:speed@10',
    'event:Died@11',
    'field:_coins@12',
    'field:_map@13',
    'property:Coins@15',
    'property:Alive@16',
    'constructor:PlayerController@18',
    'method:Awake@20',
    'method:LoadAsync@27',
    'method:Stop@31',
    'method:Name@32',
    'interface:IDamageable@35',
    'method:TakeDamage@37',
    'property:Health@38',
    'enum:State@41',
    'enumMember:Idle@41',
    'enumMember:Run@41',
    'enumMember:Dead@41',
    'record:Point@43'
  ])
})

test('symbols carry the column of their name and their depth', () => {
  const awake = outline(source).find((s) => s.name === 'Awake')!
  assert.equal(source[awake.line - 1].slice(awake.col, awake.col + 5), 'Awake')
  assert.equal(awake.depth, 2)
})

test('wordAt finds the identifier under a column', () => {
  assert.deepEqual(wordAt('    _body.velocity = x;', 7), { word: '_body', start: 4 })
  assert.deepEqual(wordAt('Stop();', 4), { word: 'Stop', start: 0 })
  assert.equal(wordAt('a + b', 2), null)
  assert.equal(wordAt('x = 42;', 5), null)
})

test('declarations put types before members and skip constructors', () => {
  const found = declarationsOf('PlayerController', outline(source)).map((s) => s.kind)
  assert.deepEqual(found, ['class'])
  assert.deepEqual(declarationsOf('IDamageable', outline(source)).map((s) => s.line), [35])
})

const foldSource = `using System;
using UnityEngine;

namespace Game
{
    /// <summary>
    /// Moves the <see cref="T:Player"/>.
    /// </summary>
    [Serializable]
    public class Mover
    {
        #region Fields
        private int a;
        #endregion

        public int Speed => a;

        public void Move(int step)
        {
            a += step;
        }
    }
}`.split('\n')

test('fold ranges: usings, namespace, type, region, method, docs; one-liners do not fold', () => {
  const folds = foldRanges(foldSource).map((f) => `${f.kind}:${f.start}-${f.end}`)
  assert.deepEqual(folds, ['usings:1-2', 'namespace:4-23', 'comment:6-8', 'type:10-22', 'region:12-14', 'member:18-21'])
})

test('signature and doc of a declaration', () => {
  assert.equal(signatureAt(foldSource, 18), 'public void Move(int step)')
  assert.equal(signatureAt(foldSource, 16), 'public int Speed')
  assert.equal(signatureAt(['public static T Get<T>(', '    int id,', '    bool x) where T : class', '{'], 1), 'public static T Get<T>(int id, bool x) where T : class')
  assert.equal(docAbove(foldSource, 10), 'Moves the Player.')
  assert.equal(docAbove(foldSource, 18), '')
})

test('brace and indent folds for other languages', async () => {
  const { braceFolds, indentFolds } = await import('./csharp')
  assert.deepEqual(braceFolds(['{', '  "a": [', '    1,', '    2', '  ]', '}']).map((f) => `${f.start}-${f.end}`), ['1-6', '2-5'])
  assert.deepEqual(braceFolds(['{ }']), [])
  assert.deepEqual(indentFolds(['a:', '  b: 1', '  c:', '    - x', '    - y', 'd: 2']).map((f) => `${f.start}-${f.end}`), ['1-5', '3-5'])
})

test('parameters on their own lines belong to the method, wherever its bracket is', () => {
  for (const head of [['    private void Play', '    ('], ['    private void Play(', '']]) {
    const lines = ['public class A : B', '{', ...head, '        float tabTo,', '        TabData next = null,', '        Action callback = null', '    )', '    {', '        Kill();', '    }', '', '    private int count;', '}']
    assert.deepEqual(outline(lines).map((s) => `${s.kind} ${s.name}`), ['class A', 'method Play', 'field count'])
    assert.ok(foldRanges(lines).some((f) => f.start === 3 && f.end === 11 && f.kind === 'member'))
    assert.equal(signatureAt(lines, 3), 'private void Play(float tabTo, TabData next = null, Action callback = null)')
  }
  const unfinished = ['class A', '{', '    void M(', '    {', '    }', '    int b;', '}']
  assert.deepEqual(outline(unfinished).map((s) => s.name), ['A', 'M', 'b'])
})

test('isTypePosition tells a type from a field of the same name', () => {
  const at = (line: string, from = 0) => isTypePosition(line, line.indexOf('Health', from), 'Health')
  assert.equal(at('    public Health Health;'), true)
  assert.equal(at('    public Health Health;', 14), false)
  assert.equal(at('    Health[] all;'), true)
  assert.equal(at('    Health? one;'), true)
  assert.equal(at('    x = new Health();'), true)
  assert.equal(at('    List<Health> list;'), true)
  assert.equal(at('    Health += 1;'), false)
  assert.equal(at('    if (Health is null) return;'), false)
  assert.equal(at('    return Health;'), false)
  assert.equal(at('    var a = b ? Health : c;'), false)
})
