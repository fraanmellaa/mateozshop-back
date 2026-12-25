"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

interface SendEmailModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Devuelve true si el email ha salido; si no, el modal se queda abierto con el texto. */
  onSend: (subject: string, message: string) => Promise<boolean>;
  userEmail: string;
  userName: string;
}

export default function SendEmailModal({
  isOpen,
  onClose,
  onSend,
  userEmail,
  userName,
}: SendEmailModalProps) {
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || !subject.trim() || !message.trim()) return;
    if (!confirm(`¿Enviar este email a ${userEmail}?`)) return;

    setIsLoading(true);
    let sent = false;
    try {
      sent = await onSend(subject.trim(), message.trim());
    } finally {
      setIsLoading(false);
    }
    if (sent) reset();
  };

  const reset = () => {
    setSubject("");
    setMessage("");
    onClose();
  };

  // Cerrar sin enviar no borra lo escrito, por si se cierra sin querer.
  const handleClose = () => {
    if (isLoading) return;
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Enviar email al usuario</DialogTitle>
          <DialogDescription>
            Para <strong>{userName}</strong> ({userEmail})
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="subject">Asunto</Label>
            <Input
              id="subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Asunto del email"
              required
              className="mt-2"
            />
          </div>

          <div>
            <Label htmlFor="message">Mensaje</Label>
            <textarea
              id="message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Escribe tu mensaje aquí..."
              required
              rows={8}
              className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 mt-2"
            />
          </div>

          <div className="p-3 bg-yellow-50 dark:bg-yellow-950/20 rounded-md">
            <p className="text-sm text-yellow-800 dark:text-yellow-200">
              Sale desde el correo de MateoZ Shop y el usuario lo recibe tal
              cual lo escribas.
            </p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={handleClose} disabled={isLoading}>
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isLoading || !subject.trim() || !message.trim()}
            >
              {isLoading ? "Enviando..." : "Enviar email"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
