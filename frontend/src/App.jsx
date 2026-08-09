import { useEffect, useState } from "react";

export default function App() {
  const [users, setUsers] = useState([]);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  const load = () =>
    fetch("/api/users")
      .then((r) => {
        if (!r.ok) throw new Error("加载失败");
        return r.json();
      })
      .then(setUsers)
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const addUser = async (e) => {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      setError("添加失败");
      return;
    }
    setName("");
    load();
  };

  return (
    <div className="container">
      <h1>CICD - 自动部署 - 20260809</h1>
      <p className="subtitle">React + Node.js + Prisma + PostgreSQL</p>

      {error && <p className="error">{error}</p>}

      <ul>
        {users.map((u) => (
          <li key={u.id}>{u.name}</li>
        ))}
      </ul>

      <form onSubmit={addUser}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="输入用户名"
          required
        />
        <button type="submit">添加</button>
      </form>
    </div>
  );
}
