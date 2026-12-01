import { Router, Request, Response } from "express";
import { registerUser } from "../register.js";

const router = Router();

router.post("/register", async (req: Request, res: Response) => {
  try {
    const { name, email, password } = req.body ?? {};

    if (!name || typeof name !== "string" || name.trim().length < 2) {
      return res.status(400).json({ error: "El nombre es obligatorio (mínimo 2 caracteres)" });
    }

    if (!email || typeof email !== "string" || !email.includes("@")) {
      return res.status(400).json({ error: "Ingresá un correo electrónico válido" });
    }

    if (!password || typeof password !== "string" || password.length < 6) {
      return res.status(400).json({ error: "La contraseña debe tener al menos 6 caracteres" });
    }

    const created = await registerUser({ name, email, password });

    return res.status(201).json({
      message: "Usuario registrado y billetera creada con éxito",
      data: created,
    });
  } catch (error: unknown) {
    const pgError = error as { code?: string };

    if (pgError?.code === "23505") {
      return res.status(409).json({ error: "Ya existe un usuario registrado con ese correo" });
    }

    console.error("Error en POST /register:", error);
    return res.status(500).json({ error: "Error interno del servidor al registrar el usuario" });
  }
});

export default router;