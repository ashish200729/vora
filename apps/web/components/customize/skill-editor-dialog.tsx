'use client';

import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useSkillActions, type Skill } from '@/lib/skills/store';

interface SkillEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  skill?: Skill | null;
}

function SkillEditorForm({ skill, onClose }: { skill?: Skill | null; onClose: () => void }) {
  const actions = useSkillActions();
  const nameId = useId();
  const descriptionId = useId();
  const instructionsId = useId();

  const [name, setName] = useState(skill?.name ?? '');
  const [description, setDescription] = useState(skill?.description ?? '');
  const [instructions, setInstructions] = useState(skill?.instructions ?? '');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedInstructions = instructions.trim();
    if (!trimmedName) {
      setError('Give the skill a name.');
      return;
    }
    if (!trimmedInstructions) {
      setError('Add the instructions Vora should follow.');
      return;
    }

    if (skill) {
      actions.update(skill.id, {
        name: trimmedName,
        description,
        instructions: trimmedInstructions,
      });
    } else {
      actions.create({
        name: trimmedName,
        description,
        instructions: trimmedInstructions,
        enabled: true,
      });
    }
    onClose();
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{skill ? 'Edit skill' : 'New skill'}</DialogTitle>
        <DialogDescription>
          Skills are reusable instructions. Enable a skill to add its guidance to Vora when it works
          on a task.
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Conventional commits"
          autoFocus
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={descriptionId}>Description (optional)</Label>
        <Input
          id={descriptionId}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Short summary shown in lists"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={instructionsId}>Instructions</Label>
        <Textarea
          id={instructionsId}
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
          placeholder="What should Vora do when this skill is active?"
          className="min-h-32"
        />
      </div>

      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit">{skill ? 'Save skill' : 'Create skill'}</Button>
      </DialogFooter>
    </form>
  );
}

export function SkillEditorDialog({ open, onOpenChange, skill }: SkillEditorDialogProps) {
  const formKey = `${skill?.id ?? 'new'}:${open ? 'open' : 'closed'}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" showCloseButton>
        <SkillEditorForm key={formKey} skill={skill} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
